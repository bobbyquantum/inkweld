import { HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import {
  type Element,
  ElementType,
  type Project,
  ProjectsService,
} from '@inkweld/index';
import { elementsWithDocuments } from '@models/trash';
import { firstValueFrom } from 'rxjs';
import * as Y from 'yjs';

import { LoggerService } from '../core/logger.service';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { addressKey } from '../local/copy-plan';
import { DocumentStorageService } from '../local/document-storage.service';
import { MediaSyncService } from '../local/media-sync.service';
import {
  isSharedId,
  ProjectActivationService,
} from '../local/project-activation.service';
import { DocumentService } from '../project/document.service';
import { DocumentSyncPlannerService } from './document-sync-planner.service';
import { initialConnectDenialReason } from './reconnect-scheduler';

/**
 * Sync stage for a project
 */
export enum SyncStage {
  Queued = 'queued',
  Metadata = 'metadata',
  Elements = 'elements',
  Documents = 'documents',
  Media = 'media',
  Worldbuilding = 'worldbuilding',
  Completed = 'completed',
  Failed = 'failed',
}

/**
 * Sync status for a single project
 */
export interface ProjectSyncStatus {
  projectKey: string;
  projectId: string;
  stage: SyncStage;
  progress: number; // 0-100 for current stage
  /** What went wrong, when there is something to say beyond "it failed" */
  error?: string;
  startedAt?: string;
  completedAt?: string;
}

/**
 * Overall sync queue state
 */
export interface SyncQueueState {
  isActive: boolean;
  totalProjects: number;
  completedProjects: number;
  failedProjects: number;
  currentProjectKey: string | null;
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
 * Service for managing project synchronization queue.
 *
 * This service:
 * - Maintains a queue of projects to sync
 * - Syncs each project methodically (metadata, elements, documents, media, worldbuilding)
 * - Provides reactive state for UI progress indicators
 * - Works only in server mode when online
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
  private readonly syncPlanner = inject(DocumentSyncPlannerService);

  /** Projects waiting to be synced */
  private queue: Project[] = [];

  /**
   * The sync status of each project by its id. Its address may change, and then
   * belong to another project.
   */
  private readonly projectStatuses = new Map<
    string,
    ReturnType<typeof signal<ProjectSyncStatus>>
  >();

  /**
   * Version counter that increments whenever the projectStatuses map changes.
   * Used to trigger reactivity in components that depend on status lookups.
   */
  readonly statusVersion = signal(0);

  /** Overall queue state */
  readonly queueState = signal<SyncQueueState>({
    isActive: false,
    totalProjects: 0,
    completedProjects: 0,
    failedProjects: 0,
    currentProjectKey: null,
  });

  /** Whether a sync operation is in progress */
  readonly isSyncing = computed(() => this.queueState().isActive);

  /** Overall progress across all projects (0-100) */
  readonly overallProgress = computed(() => {
    const state = this.queueState();
    if (state.totalProjects === 0) return 0;
    return Math.round(
      ((state.completedProjects + state.failedProjects) / state.totalProjects) *
        100
    );
  });

  /**
   * Get the sync status signal for a specific project
   */
  getProjectStatus(
    projectId: string
  ): ReturnType<typeof signal<ProjectSyncStatus>> | undefined {
    return this.projectStatuses.get(projectId);
  }

  /**
   * Check if a project is currently being synced
   */
  isProjectSyncing(projectId: string): boolean {
    const status = this.projectStatuses.get(projectId);
    if (!status) return false;
    const stage = status().stage;
    return (
      stage !== SyncStage.Queued &&
      stage !== SyncStage.Completed &&
      stage !== SyncStage.Failed
    );
  }

  /**
   * Check if a project is in the queue (including currently syncing)
   */
  isProjectInQueue(projectId: string): boolean {
    return this.projectStatuses.has(projectId);
  }

  /**
   * Start syncing all provided projects.
   * Clears any existing queue and starts fresh.
   *
   * @param projects - Array of projects to sync
   */
  async syncAllProjects(projects: Project[]): Promise<void> {
    if (this.queueState().isActive) {
      this.logger.warn('SyncQueueService', 'Sync already in progress');
      return;
    }

    // Check if we're in server mode and online
    if (this.setupService.getMode() !== 'server') {
      this.logger.warn(
        'SyncQueueService',
        'Sync only available in server mode'
      );
      return;
    }

    if (!navigator.onLine) {
      this.logger.warn('SyncQueueService', 'Cannot sync while offline');
      return;
    }

    if (projects.length === 0) {
      this.logger.info('SyncQueueService', 'No projects to sync');
      return;
    }

    this.logger.info(
      'SyncQueueService',
      `Starting sync of ${projects.length} projects`
    );

    // Clear previous state
    this.projectStatuses.clear();
    this.queue = [...projects];

    for (const project of projects) {
      const statusSignal = signal<ProjectSyncStatus>({
        projectKey: `${project.username}/${project.slug}`,
        projectId: project.id,
        stage: SyncStage.Queued,
        progress: 0,
      });
      this.projectStatuses.set(project.id, statusSignal);
    }

    // Notify subscribers that statuses have changed
    this.statusVersion.update(v => v + 1);

    // Update queue state
    this.queueState.set({
      isActive: true,
      totalProjects: projects.length,
      completedProjects: 0,
      failedProjects: 0,
      currentProjectKey: null,
    });

    // Process the queue
    await this.processQueue();
  }

  /**
   * Cancel the current sync operation
   */
  cancelSync(): void {
    if (!this.queueState().isActive) return;

    this.logger.info('SyncQueueService', 'Cancelling sync');

    // Mark remaining queued projects as cancelled
    for (const { id } of this.queue) {
      const status = this.projectStatuses.get(id);
      if (status?.().stage === SyncStage.Queued) {
        status.update(s => ({
          ...s,
          stage: SyncStage.Failed,
          error: 'Cancelled',
        }));
      }
    }

    this.queue = [];
    this.queueState.update(s => ({
      ...s,
      isActive: false,
      currentProjectKey: null,
    }));
  }

  /**
   * Process the sync queue one project at a time
   */
  private async processQueue(): Promise<void> {
    // The queue can grow or be cancelled while a project syncs, so it is
    // re-checked before each project; projects are strictly one at a time.
    const processNext = async (): Promise<void> => {
      if (this.queue.length === 0 || !this.queueState().isActive) return;
      const next = this.queue.shift()!;
      const projectKey = this.currentAddress(next);

      this.queueState.update(s => ({
        ...s,
        currentProjectKey: projectKey,
      }));

      await this.syncProject(next.id, projectKey);

      // Small delay between projects to avoid overwhelming the server
      await new Promise(resolve => setTimeout(resolve, 100));
      return processNext();
    };
    await processNext();

    // Queue complete
    this.queueState.update(s => ({
      ...s,
      isActive: false,
      currentProjectKey: null,
    }));

    const finalState = this.queueState();
    this.logger.info(
      'SyncQueueService',
      `Sync complete: ${finalState.completedProjects} succeeded, ${finalState.failedProjects} failed`
    );
  }

  /** Where a project is by now: its copy may have moved since it was queued. */
  private currentAddress(project: Project): string {
    const copy = this.activation
      .copies()
      .find(({ projectId, aside }) => projectId === project.id && !aside);
    return copy?.projectKey ?? addressKey(project);
  }

  /**
   * Sync a single project through all stages
   */
  private async syncProject(id: string, projectKey: string): Promise<void> {
    const statusSignal = this.projectStatuses.get(id);
    if (!statusSignal) return;

    const updateStatus = (
      stage: SyncStage,
      progress: number,
      error?: string
    ) => {
      statusSignal.update(s => ({
        ...s,
        stage,
        progress,
        error,
        ...(stage !== SyncStage.Queued && !s.startedAt
          ? { startedAt: new Date().toISOString() }
          : {}),
        ...(stage === SyncStage.Completed || stage === SyncStage.Failed
          ? { completedAt: new Date().toISOString() }
          : {}),
      }));
    };

    try {
      // Stage 1: Metadata
      updateStatus(SyncStage.Metadata, 0);
      const project = await this.syncMetadata(projectKey);
      if (isSharedId(id) && project.id !== id) {
        this.logger.warn(
          'SyncQueueService',
          `Another project is at ${projectKey} by now`
        );
        updateStatus(SyncStage.Failed, 0);
        this.queueState.update(s => ({
          ...s,
          failedProjects: s.failedProjects + 1,
        }));
        return;
      }
      updateStatus(SyncStage.Metadata, 100);

      // Stage 2: Elements (project structure)
      updateStatus(SyncStage.Elements, 0);
      await this.syncElements(projectKey);
      updateStatus(SyncStage.Elements, 100);

      // Stage 3: Documents
      updateStatus(SyncStage.Documents, 0);
      await this.syncDocuments(projectKey, project.id);
      updateStatus(SyncStage.Documents, 100);

      // Stage 4: Media
      updateStatus(SyncStage.Media, 0);
      await this.syncMedia(projectKey);
      updateStatus(SyncStage.Media, 100);

      // Stage 5: Worldbuilding
      updateStatus(SyncStage.Worldbuilding, 0);
      await this.syncWorldbuilding(projectKey);
      updateStatus(SyncStage.Worldbuilding, 100);

      // Complete
      updateStatus(SyncStage.Completed, 100);

      this.queueState.update(s => ({
        ...s,
        completedProjects: s.completedProjects + 1,
      }));

      this.logger.info('SyncQueueService', `Synced project: ${projectKey}`);
    } catch (err: unknown) {
      updateStatus(SyncStage.Failed, 0, failureReason(err));

      this.queueState.update(s => ({
        ...s,
        failedProjects: s.failedProjects + 1,
      }));

      this.logger.error(
        'SyncQueueService',
        `Failed to sync project: ${projectKey}`,
        err
      );
    }
  }

  /**
   * Sync project metadata (title, description, settings)
   */
  private async syncMetadata(projectKey: string): Promise<Project> {
    const [username, slug] = projectKey.split('/');

    // Fetch latest project from server to ensure we have up-to-date data
    const project = await firstValueFrom(
      this.projectsApi.getProject(username, slug)
    );

    this.logger.debug('SyncQueueService', `[${projectKey}] Metadata synced`);
    return project;
  }

  /**
   * Sync project elements (structure/tree)
   * Opens a headless WebSocket connection to push/pull the elements Yjs document.
   */
  private async syncElements(projectKey: string): Promise<void> {
    const [username, slug] = projectKey.split('/');
    await this.documentService.syncElementsToServer(username, slug);
    this.logger.debug('SyncQueueService', `[${projectKey}] Elements synced`);
  }

  /**
   * Sync all documents in the project.
   * Discovers ITEM elements from the local elements Yjs doc, then syncs each prose document.
   */
  private async syncDocuments(
    projectKey: string,
    projectId: string
  ): Promise<void> {
    const [username, slug] = projectKey.split('/');
    const elements = await this.loadElementsFromIndexedDB(username, slug);

    const documentIds = elements
      .filter(el => el.type === ElementType.Item)
      .map(el => `${username}:${slug}:${el.id}`);

    if (documentIds.length === 0) {
      this.logger.debug(
        'SyncQueueService',
        `[${projectKey}] No documents to sync`
      );
      return;
    }

    // Skip documents whose server revision and local state vector are both
    // unchanged since this device last synced them.
    const plan = await this.syncPlanner.plan(username, slug, documentIds);

    if (plan.toSync.length === 0) {
      this.logger.info(
        'SyncQueueService',
        `[${projectKey}] All ${documentIds.length} documents already synced, skipping WebSockets`
      );
      return;
    }

    const result = await this.documentService.syncDocumentsToServer(
      plan.toSync
    );

    // Checkpoint successful documents so the next sync can skip them. Only
    // revisions that stayed stable across the run are recorded (see planner).
    await this.syncPlanner.record(
      username,
      slug,
      plan,
      result.digests,
      projectId
    );

    this.logger.debug(
      'SyncQueueService',
      `[${projectKey}] Documents synced: ${result.success.length} ok, ` +
        `${result.failed.length} failed, ${plan.skipped.length} skipped`
    );
  }

  /**
   * Sync media files (cover image, media library)
   * Downloads any media that exists on server but not locally
   */
  private async syncMedia(projectKey: string): Promise<void> {
    try {
      // Check what needs to be synced
      const syncState = await this.mediaSyncService.checkSyncStatus(projectKey);

      if (syncState.needsDownload > 0) {
        this.logger.debug(
          'SyncQueueService',
          `[${projectKey}] Downloading ${syncState.needsDownload} media files`
        );

        // Download all missing media from server
        await this.mediaSyncService.downloadAllFromServer(projectKey);

        this.logger.debug(
          'SyncQueueService',
          `[${projectKey}] Media synced (${syncState.needsDownload} downloaded)`
        );
      } else {
        this.logger.debug(
          'SyncQueueService',
          `[${projectKey}] Media already synced`
        );
      }
    } catch (error) {
      // Log the actual error for debugging, but don't fail the sync
      const message = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(
        'SyncQueueService',
        `[${projectKey}] Media sync failed: ${message}`
      );
    }
  }

  /**
   * Sync worldbuilding schemas and data.
   * Discovers WORLDBUILDING elements from the local elements Yjs doc, then syncs each.
   */
  private async syncWorldbuilding(projectKey: string): Promise<void> {
    const [username, slug] = projectKey.split('/');
    const elements = await this.loadElementsFromIndexedDB(username, slug);

    const rowNames = new Map(
      elements
        .filter(el => el.type === ElementType.Worldbuilding)
        .map(el => [`worldbuilding:${username}:${slug}:${el.id}`, el.name])
    );

    if (rowNames.size === 0) {
      this.logger.debug(
        'SyncQueueService',
        `[${projectKey}] No worldbuilding elements to sync`
      );
      return;
    }

    const result = await this.documentService.syncWorldbuildingToServerBatch(
      [...rowNames.keys()],
      undefined,
      undefined,
      undefined,
      rowNames
    );
    this.logger.debug(
      'SyncQueueService',
      `[${projectKey}] Worldbuilding synced: ${result.success.length} ok, ${result.failed.length} failed`
    );
  }

  /** Load the elements array from IndexedDB for a project. */
  private loadElementsFromIndexedDB(
    username: string,
    slug: string
  ): Promise<Element[]> {
    const serverDocId = `${username}:${slug}:elements`;
    const localDocId = `${this.storageContext.getPrefix()}${serverDocId}`;

    return this.documentStorage.use(localDocId, new Y.Doc(), ({ doc }) =>
      elementsWithDocuments(doc)
    );
  }

  /**
   * Reset sync state (clear all statuses)
   */
  reset(): void {
    this.queue = [];
    this.projectStatuses.clear();
    this.statusVersion.update(v => v + 1);
    this.queueState.set({
      isActive: false,
      totalProjects: 0,
      completedProjects: 0,
      failedProjects: 0,
      currentProjectKey: null,
    });
  }
}
