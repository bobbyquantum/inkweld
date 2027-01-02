import { HttpErrorResponse } from '@angular/common/http';
import {
  computed,
  inject,
  Injectable,
  signal,
  type WritableSignal,
} from '@angular/core';
import { chunk, forEachSequential } from '@inkweld/async';
import {
  type Element,
  ElementType,
  type Project,
  ProjectsService,
} from '@inkweld/index';
import { elementsIncludingTrash, elementsWithDocuments } from '@models/trash';
import { firstValueFrom } from 'rxjs';
import * as Y from 'yjs';

import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { addressKey, addressOf, type ProjectCopy } from '../local/copy-plan';
import { DocumentStorageService } from '../local/document-storage.service';
import { LocalProjectDataService } from '../local/local-project-data.service';
import { MediaSyncService } from '../local/media-sync.service';
import {
  isSharedId,
  ProjectActivationService,
} from '../local/project-activation.service';
import { DocumentService } from '../project/document.service';
import { ProjectService } from '../project/project.service';
import { DocumentSyncPlannerService } from './document-sync-planner.service';
import { initialConnectDenialReason } from './reconnect-scheduler';

/**
 * Documents that are synced at once. Before the next ones it is looked whether
 * the project is still to be synced.
 */
const DOCUMENT_CONCURRENCY = 3;

/**
 * Sync stage for a project. The texts come before the files, which can take
 * much longer.
 */
export enum SyncStage {
  Queued = 'queued',
  Metadata = 'metadata',
  Elements = 'elements',
  Documents = 'documents',
  Worldbuilding = 'worldbuilding',
  Media = 'media',
  Completed = 'completed',
  Failed = 'failed',
}

/** What a project lacks after a sync that otherwise went through. */
export interface UnsyncedParts {
  /** Chapters, characters, places and the like */
  documents: number;
  /** Files that are only on the server; null if it couldn't be asked for them */
  files: number | null;
}

/**
 * Sync status for a single project
 */
export interface ProjectSyncStatus {
  stage: SyncStage;
  /** What went wrong, when there is something to say beyond "it failed" */
  error?: string;
  /** Set if the sync went on without some of the project */
  unsynced?: UnsyncedParts;
  isCancelled?: true;
}

/** What has to be known of a project to sync it. */
export type QueuedProject = Pick<Project, 'id' | 'username' | 'slug'>;

interface QueueEntry {
  readonly project: QueuedProject;
  readonly status: WritableSignal<ProjectSyncStatus>;
  /** When the copy that is synced was made here, if the browser can tell */
  copyMadeAt?: string;
  /** The download that ends with this sync, if it isn't just an update */
  incompleteSince?: string;
  /** It lacked something at the end of an earlier sync, and still does */
  readonly isLeftOver?: true;
}

/** Ends the sync of a project that isn't to be synced any more. */
class SyncStopped extends Error {}

function hasEnded({ stage }: ProjectSyncStatus): boolean {
  return stage === SyncStage.Completed || stage === SyncStage.Failed;
}

/** Those that go on saying what they lack while other projects are synced. */
function leftOver(entries: readonly QueueEntry[]): QueueEntry[] {
  return entries
    .filter(({ status }) => {
      const { stage, isCancelled } = status();
      return stage === SyncStage.Failed && !isCancelled;
    })
    .map(entry => ({ ...entry, isLeftOver: true }));
}

/**
 * What the server or the failing step said, or undefined if it said nothing
 * that a writer can read.
 */
function failureReason(err: unknown): string | undefined {
  if (initialConnectDenialReason(err) !== null) return undefined;
  // Not an Error: as text it would read "[object Object]"
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { error?: unknown; message?: unknown } | null;
    const text = body?.message ?? body?.error;
    return typeof text === 'string' ? text : undefined;
  }
  return err instanceof Error ? err.message : undefined;
}

/**
 * Brings projects up to date with the server, one after the other: their tree,
 * chapters, worldbuilding entries and files. Only in a server profile.
 *
 * A project that lacks something at the end has failed, and its status says
 * what. The rest of it is synced all the same.
 */
@Injectable({
  providedIn: 'root',
})
export class SyncQueueService {
  private readonly activation = inject(ProjectActivationService);
  private readonly logger = inject(LoggerService);
  private readonly setupService = inject(SetupService);
  private readonly projectsApi = inject(ProjectsService);
  private readonly mediaSyncService = inject(MediaSyncService);
  private readonly documentService = inject(DocumentService);
  private readonly storageContext = inject(StorageContextService);
  private readonly documentStorage = inject(DocumentStorageService);
  private readonly localProjectData = inject(LocalProjectDataService);
  private readonly projectService = inject(ProjectService);
  private readonly syncPlanner = inject(DocumentSyncPlannerService);

  /**
   * What was asked for since the last time that nothing was left to sync, and
   * earlier ones that still lack something. Each project once.
   */
  private readonly entries = signal<readonly QueueEntry[]>([]);

  /** Without projects that were taken off this device since. */
  private readonly current = computed(() =>
    this.entries().filter(entry => this.isCurrent(entry))
  );

  /**
   * The last status of each project by its id. Its address may change, and then
   * belong to another project.
   */
  private readonly statuses = computed(
    () =>
      new Map(this.current().map(({ project, status }) => [project.id, status]))
  );

  /** Works through the entries. Set as long as it does. */
  private running: Promise<void> | null = null;

  /** Whether a sync operation is in progress */
  readonly isSyncing = computed(() =>
    this.current().some(({ status }) => !hasEnded(status()))
  );

  /** Overall progress across all projects that were asked for (0-100) */
  readonly overallProgress = computed(() => {
    const entries = this.current().filter(({ isLeftOver }) => !isLeftOver);
    if (entries.length === 0) return 0;
    const ended = entries.filter(({ status }) => hasEnded(status()));
    return Math.round((ended.length / entries.length) * 100);
  });

  /** How far the last sync of a project is, or how it ended */
  getProjectStatus(projectId: string): ProjectSyncStatus | undefined {
    return this.statuses().get(projectId)?.();
  }

  /**
   * Sync these projects, after those that wait already. One that waits, or is
   * being synced, isn't added a second time.
   *
   * @returns Resolves once no project waits any more
   */
  syncAllProjects(projects: readonly QueuedProject[]): Promise<void> {
    if (this.setupService.getMode() !== 'server') {
      this.logger.warn(
        'SyncQueueService',
        'Sync only available in server mode'
      );
      return Promise.resolve();
    }

    if (!navigator.onLine) {
      this.logger.warn('SyncQueueService', 'Cannot sync while offline');
      return Promise.resolve();
    }

    const unfinished = this.current().filter(
      ({ status }) => !hasEnded(status())
    );
    const known = new Set(unfinished.map(({ project }) => project.id));
    const added = projects
      .filter(({ id }) => !known.has(id))
      .map(project => this.newEntry(project));
    if (added.length === 0) {
      this.logger.info('SyncQueueService', 'No projects to sync');
      return this.running ?? Promise.resolve();
    }

    this.logger.info(
      'SyncQueueService',
      `Starting sync of ${added.length} projects`
    );
    const asked = new Set(added.map(({ project }) => project.id));
    const earlier = this.current().filter(
      ({ project }) => !asked.has(project.id)
    );
    // What became of earlier ones is shown until something new begins
    this.entries.set([
      ...(unfinished.length > 0 ? earlier : leftOver(earlier)),
      ...added,
    ]);
    this.running ??= Promise.resolve().then(() => this.processQueue());
    return this.running;
  }

  /**
   * Cancel the current sync operation. What is being synced right now stops
   * after the documents that are on their way.
   */
  cancelSync(): void {
    const unfinished = this.current().filter(
      ({ status }) => !hasEnded(status())
    );
    if (unfinished.length === 0) return;

    this.logger.info('SyncQueueService', 'Cancelling sync');
    for (const { project, status } of unfinished) {
      status.set({ stage: SyncStage.Failed, isCancelled: true });
      // Or the app would go on with it at its next start
      void this.activation.endDownload(
        this.addressOf(project),
        this.copyOf(project)?.incompleteSince
      );
    }
  }

  private newEntry(project: QueuedProject): QueueEntry {
    return {
      project,
      status: signal<ProjectSyncStatus>({ stage: SyncStage.Queued }),
      copyMadeAt: this.copyOf(project)?.activatedAt,
    };
  }

  /** The copy of a project on this device, where it is by now. */
  private copyOf(project: QueuedProject): ProjectCopy | undefined {
    const copies = this.activation.copies().filter(({ aside }) => !aside);
    return (
      copies.find(({ projectId }) => projectId === project.id) ??
      copies.find(
        ({ projectId, projectKey }) =>
          !projectId && projectKey === addressKey(project)
      )
    );
  }

  private addressOf(project: QueuedProject): string {
    return this.copyOf(project)?.projectKey ?? addressKey(project);
  }

  /**
   * Whether an entry is about what this device has of a project now. Somebody
   * can take it off the device while it waits or is synced, and download it
   * again. While it waits it may also move to another address.
   */
  private isCurrent({ project, status, copyMadeAt }: QueueEntry): boolean {
    if (!copyMadeAt) return true;
    const copy = this.copyOf(project);
    return status().stage === SyncStage.Queued
      ? copy !== undefined
      : copy?.activatedAt === copyMadeAt;
  }

  private isWanted(entry: QueueEntry): boolean {
    return !entry.status().isCancelled && this.isCurrent(entry);
  }

  /**
   * Sync one project after the other, and those too that are added meanwhile.
   */
  private async processQueue(): Promise<void> {
    const next = this.current().find(
      ({ status }) => status().stage === SyncStage.Queued
    );
    if (!next) {
      // At once, so that whatever is added from now on starts it again
      this.running = null;
      return;
    }

    await this.syncProject(next);
    // Small delay between projects to avoid overwhelming the server
    await new Promise(resolve => setTimeout(resolve, 100));
    return this.processQueue();
  }

  /** Sync a single project through all stages. Never rejects. */
  private async syncProject(entry: QueueEntry): Promise<void> {
    const { project, status } = entry;
    const projectKey = this.addressOf(project);
    const copy = this.copyOf(project);
    entry.copyMadeAt = copy?.activatedAt;
    entry.incompleteSince = copy?.incompleteSince;

    let outcome: ProjectSyncStatus;
    try {
      outcome = await this.syncParts(entry, projectKey);
    } catch (error: unknown) {
      outcome = { stage: SyncStage.Failed, error: failureReason(error) };
      if (this.isWanted(entry)) {
        this.logger.error(
          'SyncQueueService',
          `Failed to sync project: ${projectKey}`,
          error
        );
      }
    }

    if (this.isWanted(entry)) {
      if (outcome.stage === SyncStage.Completed) {
        await this.activation.endDownload(projectKey, entry.incompleteSince);
      }
      status.set(outcome);
    } else if (this.copyOf(project)) {
      // It went to another address, or was taken off and downloaded again
      if (!status().isCancelled) void this.syncAllProjects([project]);
    } else if (entry.copyMadeAt) {
      await this.removeLeftovers(projectKey);
    }
  }

  /**
   * Somebody took a project off this device while it was synced. What was on
   * its way then was stored after all the rest had been removed.
   */
  private async removeLeftovers(projectKey: string): Promise<void> {
    // By now it may be the address of another project, or that of a copy which
    // is being moved from there
    if (
      this.activation.isActivated(projectKey) ||
      this.activation.isBeingLeft(projectKey)
    ) {
      return;
    }
    const { username, slug } = addressOf(projectKey);
    await this.localProjectData.removeContent(username, slug);
  }

  /** The next stage of a project, unless it isn't to be synced any more. */
  private enter(entry: QueueEntry, stage: SyncStage): void {
    if (!this.isWanted(entry)) throw new SyncStopped();
    entry.status.set({ stage });
  }

  /** Resolves to how it ended. Rejects if it couldn't go on after a stage. */
  private async syncParts(
    entry: QueueEntry,
    projectKey: string
  ): Promise<ProjectSyncStatus> {
    const { username, slug } = addressOf(projectKey);
    const { id } = entry.project;

    this.enter(entry, SyncStage.Metadata);
    const project = await firstValueFrom(
      this.projectsApi.getProject(username, slug)
    );
    if (isSharedId(id) && project.id !== id) {
      this.logger.warn(
        'SyncQueueService',
        `Another project is at ${projectKey} by now`
      );
      return { stage: SyncStage.Failed };
    }
    await this.projectService.keepProject(project);

    this.enter(entry, SyncStage.Elements);
    await this.documentService.syncElementsToServer(username, slug);
    const elements = await this.loadElementsFromIndexedDB(project, projectKey);

    this.enter(entry, SyncStage.Documents);
    const chapters = await this.syncDocuments(
      entry,
      projectKey,
      project.id,
      elements
    );

    this.enter(entry, SyncStage.Worldbuilding);
    const sheets = await this.syncWorldbuilding(entry, projectKey, elements);

    this.enter(entry, SyncStage.Media);
    const files = await this.syncMedia(entry, projectKey);

    const unsynced = { documents: chapters + sheets, files };
    if (unsynced.documents === 0 && unsynced.files === 0) {
      this.logger.info('SyncQueueService', `Synced project: ${projectKey}`);
      return { stage: SyncStage.Completed };
    }
    this.logger.warn(
      'SyncQueueService',
      `Synced only some of ${projectKey}`,
      unsynced
    );
    return { stage: SyncStage.Failed, unsynced };
  }

  /**
   * Sync all documents in the project.
   *
   * @returns How many couldn't be synced
   */
  private async syncDocuments(
    entry: QueueEntry,
    projectKey: string,
    projectId: string,
    elements: Element[]
  ): Promise<number> {
    const { username, slug } = addressOf(projectKey);
    const documentIds = elements
      .filter(el => el.type === ElementType.Item)
      .map(el => `${username}:${slug}:${el.id}`);
    if (documentIds.length === 0) return 0;

    // Skip documents whose server revision and local state vector are both
    // unchanged since this device last synced them.
    const plan = await this.syncPlanner.plan(username, slug, documentIds);
    if (plan.toSync.length === 0) {
      this.logger.info(
        'SyncQueueService',
        `[${projectKey}] All ${documentIds.length} documents already synced, skipping WebSockets`
      );
      return 0;
    }

    const digests = await this.syncWhileWanted(entry, plan.toSync, ids =>
      this.documentService.syncDocumentsToServer(ids, DOCUMENT_CONCURRENCY)
    );

    // Checkpoint successful documents so the next sync can skip them. Only
    // revisions that stayed stable across the run are recorded (see planner).
    if (this.isCurrent(entry)) {
      await this.syncPlanner.record(username, slug, plan, digests, projectId);
    }
    return plan.toSync.length - digests.size;
  }

  /**
   * Sync worldbuilding schemas and data.
   *
   * @returns How many entries couldn't be synced
   */
  private async syncWorldbuilding(
    entry: QueueEntry,
    projectKey: string,
    elements: Element[]
  ): Promise<number> {
    const { username, slug } = addressOf(projectKey);
    const rowNames = new Map(
      elements
        .filter(el => el.type === ElementType.Worldbuilding)
        .map(el => [`worldbuilding:${username}:${slug}:${el.id}`, el.name])
    );
    const digests = await this.syncWhileWanted(
      entry,
      [...rowNames.keys()],
      ids =>
        this.documentService.syncWorldbuildingToServerBatch(
          ids,
          DOCUMENT_CONCURRENCY,
          undefined,
          undefined,
          rowNames
        )
    );
    return rowNames.size - digests.size;
  }

  /**
   * Sync documents, a few at once, until somebody cancels it or the connection
   * is lost: each one left would only wait for an answer in vain.
   *
   * @returns The digests of those that were synced, by document
   */
  private async syncWhileWanted(
    entry: QueueEntry,
    documentIds: string[],
    sync: (
      ids: string[]
    ) => ReturnType<DocumentService['syncDocumentsToServer']>
  ): Promise<Map<string, string>> {
    const synced = new Map<string, string>();
    // Sequential batches: each one runs concurrently, the next starts after.
    await forEachSequential(
      chunk(documentIds, DOCUMENT_CONCURRENCY),
      async ids => {
        if (!navigator.onLine || !this.isWanted(entry)) return;
        const { digests } = await sync(ids);
        for (const [id, digest] of digests) synced.set(id, digest);
      }
    );
    return synced;
  }

  /**
   * Download the files that are only on the server.
   *
   * @returns How many of them aren't here now, or null if nobody knows
   */
  private async syncMedia(
    entry: QueueEntry,
    projectKey: string
  ): Promise<number | null> {
    try {
      const { needsDownload } =
        await this.mediaSyncService.checkSyncStatus(projectKey);
      if (needsDownload === 0) return 0;
    } catch (error) {
      this.logger.warn(
        'SyncQueueService',
        `[${projectKey}] Could not list the files`,
        error
      );
      return null;
    }

    try {
      await this.mediaSyncService.downloadAllFromServer(projectKey, () =>
        this.isWanted(entry)
      );
      return 0;
    } catch (error) {
      this.logger.warn(
        'SyncQueueService',
        `[${projectKey}] Could not download all files`,
        error
      );
      const { items } = this.mediaSyncService.getSyncState(projectKey)();
      return items.filter(({ status }) => status === 'server-only').length;
    }
  }

  /**
   * The elements that this device has of a project, whose documents are to be
   * synced. Whoever can restore something from the Trash gets that too.
   */
  private loadElementsFromIndexedDB(
    { access }: Project,
    projectKey: string
  ): Promise<Element[]> {
    const { username, slug } = addressOf(projectKey);
    const localDocId = `${this.storageContext.getPrefix()}${username}:${slug}:elements`;

    return this.documentStorage.use(localDocId, new Y.Doc(), ({ doc }) =>
      access?.canWrite === false
        ? elementsWithDocuments(doc)
        : elementsIncludingTrash(doc)
    );
  }
}
