import { HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { chunk, forEachSequential, mapSequential } from '@inkweld/async';
import {
  type Element,
  ElementType,
  type Project,
  ProjectsService,
} from '@inkweld/index';
import { TranslocoService } from '@jsverse/transloco';
import { elementsIncludingTrash } from '@models/trash';
import { LoggerService } from '@services/core/logger.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { BackgroundSyncService } from '@services/local/background-sync.service';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { LocalSnapshotService } from '@services/local/local-snapshot.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import {
  MediaQuotaExceededError,
  type MediaSyncItem,
  MediaSyncService,
} from '@services/local/media-sync.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import { ProjectSyncService } from '@services/local/project-sync.service';
import { AutoSnapshotService } from '@services/project/auto-snapshot.service';
import { DocumentService } from '@services/project/document.service';
import { UnifiedSnapshotService } from '@services/project/unified-snapshot.service';
import { firstValueFrom, timeout } from 'rxjs';
import * as Y from 'yjs';

import { withLock } from '../../utils/with-lock';
import { describeMissing } from './describe-missing';
import {
  type DocumentSyncManifest,
  DocumentSyncManifestService,
  serverDocumentId,
} from './document-sync-manifest.service';
import {
  DocumentSyncPlannerService,
  type ServerProject,
} from './document-sync-planner.service';
import { areUnrelated, NotKeptError } from './server-copy';

/** How long the server may take to say whether it has a project. */
const SERVER_TIMEOUT_MS = 15_000;

/** Documents sent at once, as in the other bulk syncs. */
const UPLOAD_CONCURRENCY = 3;

/**
 * After this many documents, what has arrived is noted, so that a line that
 * breaks costs only what was sent since.
 */
const CHECKPOINT_INTERVAL = 30;

/**
 * After this many batches in a row of which nothing arrived, the rest is only
 * named: each document can take half a minute to fail.
 */
const MAX_FAILED_BATCHES = 2;

/**
 * Published books and pages are kept among the media, with 12 characters or
 * the server's UUID in their id. They reach the server on a route of their
 * own, and it refuses most of them as media.
 */
function isPublishedFile({
  mediaId,
  mimeType = '',
}: Pick<MediaSyncItem, 'mediaId' | 'mimeType'>): boolean {
  return (
    /^published-(?:[\w-]{12}|[\da-f-]{36})$/i.test(mediaId) &&
    // A picture can have such a name, too.
    !/^(?:image|audio|video)\//.test(mimeType)
  );
}

/**
 * What is sent and named: all of a project, or only the tree, chapters and
 * entries, for whoever leaves the rest on this device.
 */
export type UploadScope = 'everything' | 'documents';

export interface ProjectUploadResult {
  /**
   * False when the server couldn't be asked: {@link missing} is then what
   * isn't known to be there, and files and snapshots are not in it.
   */
  reached: boolean;
  /** What the server doesn't have, in the writer's words. */
  missing: string[];
}

/** Something of a project in which this device has more than the server. */
export interface RefusedDocument {
  documentId: string;
  /** The name of the chapter or entry, or what the tree is called */
  name: string;
}

/** What came out when a project was compared with the server's. */
export interface SendOutcome {
  /** What the server refuses, as the user may only read the project by now */
  refused: RefusedDocument[];
  /** Ids of edited documents that the server could not be asked about */
  unknown: string[];
}

/**
 * Sends a project of the active server profile completely, whether or not it
 * is open: the project itself if it still waits to be created, its details
 * and cover, the tree, every chapter and entry, files and snapshots.
 *
 * For whoever has to be sure that the server has all of it, before calling a
 * project moved or deleting the copy on this device. The result names what is
 * still missing. What the server is known to hold isn't opened again, so a
 * project without changes takes a few requests, however long it is.
 */
@Injectable({ providedIn: 'root' })
export class ProjectUploadService {
  private readonly storageContext = inject(StorageContextService);
  private readonly documentStorage = inject(DocumentStorageService);
  private readonly projectsApi = inject(ProjectsService);
  private readonly projectSync = inject(ProjectSyncService);
  private readonly activation = inject(ProjectActivationService);
  private readonly backgroundSync = inject(BackgroundSyncService);
  private readonly planner = inject(DocumentSyncPlannerService);
  private readonly manifest = inject(DocumentSyncManifestService);
  private readonly documents = inject(DocumentService);
  private readonly media = inject(MediaSyncService);
  private readonly snapshots = inject(UnifiedSnapshotService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly localSnapshots = inject(LocalSnapshotService);
  private readonly transloco = inject(TranslocoService);
  private readonly logger = inject(LoggerService);

  /** The last thing sent for each project, which the next waits for */
  private readonly lastSends = new Map<string, Promise<unknown>>();

  /**
   * Never rejects. One call runs at a time for a project, over all windows:
   * the next then finds most of it confirmed. Side by side, both would open
   * the same documents, which the Cloudflare version of the server refuses
   * after the third time. And both would convert the text of an imported
   * chapter, which would then be there twice.
   * `onProgress` gets a line to show for each step.
   */
  send(
    projectKey: string,
    onProgress: (step: string) => void = () => {},
    scope: UploadScope = 'everything'
  ): Promise<ProjectUploadResult> {
    onProgress(this.text('checking'));
    return this.whenFree(projectKey, () =>
      this.sendNow(projectKey, onProgress, scope)
    );
  }

  /**
   * Send what this device has of an open project and the server doesn't: what
   * was written here without a connection, or in a chapter that was closed
   * before it was sent, and what the server has lost since, because an older
   * backup was put in its place, say. Such a chapter would otherwise go out
   * only when it's opened here again. Snapshots that couldn't be sent when
   * they were made go too. The tree and what is on screen have connections of
   * their own. Never rejects.
   *
   * Resolves to null when nothing could be found out.
   */
  sendChanges(projectKey: string): Promise<SendOutcome | null> {
    return this.whenFree(projectKey, async () => {
      try {
        const project = await this.findOnServer(projectKey);
        if (!project) return null;
        const copyOf = await this.findCopyOf(projectKey);
        if (copyOf && copyOf !== project.id) return null;
        if (project.access?.canWrite === false) {
          return await this.findRefused(projectKey, project.id);
        }
        await this.sendDoubtful(projectKey, project.id);
        if (project.access?.isOwner !== false) {
          await this.snapshots.sendPendingSnapshots(projectKey);
        }
        return { refused: [], unknown: [] };
      } catch (error) {
        this.logger.warn(
          'ProjectUpload',
          `Could not compare ${projectKey} with the server`,
          error
        );
        return null;
      }
    });
  }

  /**
   * What was written here before the user could only read the project. The
   * server drops such changes without a word, so it is asked for its copy of
   * everything that was edited here since it last had all of it.
   */
  private async findRefused(
    projectKey: string,
    projectId: string
  ): Promise<SendOutcome> {
    const names = await this.storedDocuments(projectKey);
    const edited = new Set(await this.planner.findEdited([...names.keys()]));
    const state = await this.projectSync.getLoadedSyncState(projectKey);
    // Edits of the tree are only noted for the project as a whole
    const [tree] = names.keys();
    if (tree && state().contentPending) edited.add(tree);
    if (edited.size === 0) return { refused: [], unknown: [] };

    const askedAt = new Date().toISOString();
    const held = new Map<string, string>();
    const refused = new Set<string>();
    const unknown: string[] = [];
    // Sequential batches: a few documents at a time
    await forEachSequential(
      chunk([...edited], UPLOAD_CONCURRENCY),
      async batch => {
        const answers = await Promise.allSettled(
          batch.map(id => this.compare(id, names.get(id)!))
        );
        answers.forEach((answer, index) => {
          const id = batch[index];
          if (answer.status === 'fulfilled') {
            // Without a connection or sign-in there is no answer
            if (answer.value) held.set(id, answer.value);
            else unknown.push(id);
          } else if (answer.reason instanceof NotKeptError) {
            refused.add(id);
          } else {
            unknown.push(id);
            this.logger.warn(
              'ProjectUpload',
              `Could not compare ${id}`,
              answer.reason
            );
          }
        });
      }
    );
    const manifest = await this.readManifest(projectKey);
    await this.planner.confirm({ projectId, manifest }, held, askedAt);
    return {
      refused: [...names]
        .filter(([id]) => refused.has(id))
        .map(([documentId, name]) => ({ documentId, name })),
      unknown,
    };
  }

  /** Rejects with a {@link NotKeptError} when the server lacks something. */
  private compare(documentId: string, name: string): Promise<string | null> {
    return documentId.startsWith('worldbuilding:')
      ? this.documents.syncWorldbuildingToServer(
          documentId,
          undefined,
          undefined,
          undefined,
          name
        )
      : this.documents.syncDocumentToServer(
          documentId,
          undefined,
          undefined,
          undefined,
          true
        );
  }

  private async sendDoubtful(
    projectKey: string,
    projectId: string
  ): Promise<void> {
    const manifest = await this.readManifest(projectKey);
    const server = { projectId, manifest };
    const doubtful = await this.findDoubtful(projectKey, server);
    if (doubtful.size === 0) return;
    const left = await this.sendDocuments(projectKey, server, doubtful);
    this.logger.info(
      'ProjectUpload',
      `Compared ${doubtful.size} document(s) of ${projectKey}, ${left.length} could not be sent`
    );
  }

  /** Run something that sends a project, one at a time over all windows. */
  private whenFree<T>(projectKey: string, run: () => Promise<T>): Promise<T> {
    // Another profile can have a project at the same address.
    const key = this.storageContext.prefixDbName(projectKey);
    const last = this.lastSends.get(key) ?? Promise.resolve();
    const result = last.then(() =>
      withLock(`inkweld-send-project:${key}`, run)
    );
    this.lastSends.set(key, result);
    return result;
  }

  private async sendNow(
    projectKey: string,
    onProgress: (step: string) => void,
    scope: UploadScope
  ): Promise<ProjectUploadResult> {
    try {
      // Noted before anything is sent, so that the next start of the app
      // goes on with a project that was cut short.
      if (scope === 'everything') {
        await this.projectSync.setContentPending(projectKey, true);
      }
      const missing = await this.sendParts(projectKey, onProgress, scope);
      if (missing.length === 0 && scope === 'everything') {
        await this.projectSync.setContentPending(projectKey, false);
      }
      return { reached: true, missing };
    } catch (error) {
      this.logger.warn('ProjectUpload', `Could not send ${projectKey}`, error);
      const missing = await this.findUnsent(projectKey, scope);
      return { reached: false, missing };
    }
  }

  /**
   * Send several projects, one after the other. As soon as the server can't
   * be reached, the others are only looked at here. Never rejects.
   */
  sendAll<P extends { projectKey: string; title: string }>(
    projects: P[],
    onProgress: (step: string) => void,
    scope: UploadScope = 'everything'
  ): Promise<(P & ProjectUploadResult)[]> {
    let reached = true;
    // Sequential: progress names one project at a time.
    return mapSequential(projects, async project => {
      const { projectKey, title } = project;
      const result = reached
        ? await this.send(
            projectKey,
            step => onProgress(`${title}: ${step}`),
            scope
          )
        : { reached, missing: await this.findUnsent(projectKey, scope) };
      reached = result.reached;
      return { ...project, ...result };
    });
  }

  /**
   * What isn't known to be on the server, without asking it. Never rejects.
   */
  async findUnsent(
    projectKey: string,
    scope: UploadScope = 'everything'
  ): Promise<string[]> {
    try {
      const state = (await this.projectSync.getLoadedSyncState(projectKey))();
      if (state.pendingCreation) return [this.text('wholeProject')];
      const documents = await this.findUnsentDocuments(projectKey);
      if (scope === 'documents') return documents;
      return [...documents, ...this.unsentDetails(projectKey)];
    } catch (error) {
      this.logger.warn('ProjectUpload', `Could not read ${projectKey}`, error);
      return [];
    }
  }

  /**
   * The names of the documents here that the server isn't known to hold as
   * they are, without asking it. Rejects when they can't be read.
   */
  async findUnsentDocuments(projectKey: string): Promise<string[]> {
    const names = await this.storedDocuments(projectKey);
    const unsent = await this.planner.findUnconfirmed([...names.keys()]);
    return unsent.map(id => names.get(id)!);
  }

  /**
   * The project that the server has at the address if it was created from the
   * one here: with its title, and with nothing in it that isn't from here.
   */
  async findCreated(
    projectKey: string,
    title: string
  ): Promise<Project | null> {
    const project = await this.findOnServer(projectKey);
    if (project?.title !== title) return null;
    const isOther = await this.isAnotherProject(projectKey, project.id);
    return isOther ? null : project;
  }

  /** One line for a dialog that names what is missing of a project. */
  describe(title: string, missing: string[]): string {
    return missing.length === 0
      ? this.text('notChecked', { title })
      : describeMissing(this.transloco, title, missing);
  }

  private async sendParts(
    projectKey: string,
    onProgress: (step: string) => void,
    scope: UploadScope
  ): Promise<string[]> {
    const state = await this.projectSync.getLoadedSyncState(projectKey);
    let project = await this.findOnServer(projectKey);
    let checkedId: string | undefined;
    if (this.projectSync.hasPendingChanges(projectKey)) {
      // Titles and covers are sent to an address, whatever project is there.
      if (project && !state().pendingCreation) {
        if (await this.isNotOwn(projectKey, project.id, state().createdAs)) {
          return [this.text('wholeProject')];
        }
        checkedId = project.id;
      }
      await this.backgroundSync.syncPendingItems(projectKey);
      project = await this.findOnServer(projectKey);
    }
    // While it waits to be created, a project at its address is another one.
    if (state().pendingCreation) return [this.text('wholeProject')];
    if (!project) return this.nameStored(projectKey, scope);
    if (
      checkedId !== project.id &&
      (await this.isNotOwn(projectKey, project.id, state().createdAs))
    ) {
      return [this.text('wholeProject')];
    }

    const manifest = await this.readManifest(projectKey);
    const missing = await this.sendDocuments(
      projectKey,
      { projectId: project.id, manifest },
      await this.storedDocuments(projectKey),
      onProgress
    );
    if (scope === 'documents') return missing;
    const isOwner = project.access?.isOwner !== false;
    return [
      ...missing,
      ...(await this.sendTheRest(projectKey, isOwner, onProgress)),
    ];
  }

  /** What this device has of a project that the server doesn't have. */
  private async nameStored(
    projectKey: string,
    scope: UploadScope
  ): Promise<string[]> {
    const stored = await this.storedDocuments(projectKey);
    if (stored.size > 0) return [this.text('wholeProject')];
    if (scope === 'documents') return [];
    // A reset deletes only the documents.
    const media = await this.localStorage.listMedia(projectKey);
    const files = media.filter(item => !isPublishedFile(item)).length;
    const { length: snapshots } =
      await this.localSnapshots.listIdsForProject(projectKey);
    return [
      ...this.unsentDetails(projectKey),
      ...(files > 0 ? [this.text('files', { count: files })] : []),
      ...(snapshots > 0 ? [this.text('snapshots', { count: snapshots })] : []),
    ];
  }

  /** Send files and snapshots, and name what is left besides documents. */
  private async sendTheRest(
    projectKey: string,
    isOwner: boolean,
    onProgress: (step: string) => void
  ): Promise<string[]> {
    const missing = this.unsentDetails(projectKey);

    onProgress(this.text('sendingFiles'));
    missing.push(...(await this.sendFiles(projectKey)));

    const count = await this.countUnsentSnapshots(
      projectKey,
      isOwner,
      onProgress
    );
    if (count > 0) missing.push(this.text('snapshots', { count }));
    return missing;
  }

  /** Send the snapshots, and count those that exist nowhere but here. */
  private async countUnsentSnapshots(
    projectKey: string,
    isOwner: boolean,
    onProgress: (step: string) => void
  ): Promise<number> {
    if (isOwner) {
      const unsent = await this.snapshots.sendPendingSnapshots(
        projectKey,
        (done, total) =>
          onProgress(this.text('sendingSnapshots', { done, total }))
      );
      return unsent.length;
    }
    // The server stores them only for the project's owner. The automatic ones
    // of everybody else are no loss: the app makes them whenever they write.
    const unsent = await this.snapshots.findUnsentSnapshots(projectKey);
    return unsent.filter(s => !AutoSnapshotService.isMadeByApp(s)).length;
  }

  /**
   * The project as the server has it, or null when it has none that this user
   * may open. Rejects when the server can't be asked.
   */
  private async findOnServer(projectKey: string): Promise<Project | null> {
    const [username, slug] = projectKey.split('/');
    try {
      return await firstValueFrom(
        this.projectsApi
          .getProject(username, slug)
          .pipe(timeout(SERVER_TIMEOUT_MS))
      );
    } catch (error) {
      // 301: the project has another address on the server by now.
      const isNotHere =
        error instanceof HttpErrorResponse &&
        [301, 403, 404].includes(error.status);
      if (isNotHere) return null;
      throw error;
    }
  }

  private async isNotOwn(
    projectKey: string,
    projectId: string,
    createdAs: string | undefined
  ): Promise<boolean> {
    // What was created from here is the same one, whoever wrote in it since.
    if (createdAs === projectId) return false;
    const copyOf = await this.findCopyOf(projectKey);
    if (copyOf) return copyOf !== projectId;
    return this.isAnotherProject(projectKey, projectId);
  }

  /** The id of the project that the copy here is of, if it's known. */
  private async findCopyOf(projectKey: string): Promise<string | undefined> {
    await this.activation.initialize();
    return this.activation.projectIdOf(projectKey);
  }

  /**
   * Whether the server has another project at this address. When one is deleted
   * on another device and its name is used again, this device still has the old
   * one. Sending that would mix the two for everybody.
   */
  private async isAnotherProject(
    projectKey: string,
    projectId: string
  ): Promise<boolean> {
    const tree = `${projectKey.replace('/', ':')}:elements`;
    if (!(await this.isStored(tree))) return false;
    if (await this.planner.wasHeldBy(projectId, tree)) return false;
    return areUnrelated(
      await this.readTree(tree),
      await this.documents.readServerCopy(tree)
    );
  }

  /**
   * Send those of these documents that the server isn't known to hold: the
   * tree, chapters and entries by name. Resolves to the names of those left.
   */
  private async sendDocuments(
    projectKey: string,
    server: ServerProject,
    names: ReadonlyMap<string, string>,
    onProgress?: (step: string) => void
  ): Promise<string[]> {
    const unsent = await this.planner.findUnconfirmed(
      [...names.keys()],
      server
    );
    const missing = new Set(unsent);
    const arrived = new Map<string, string>();
    let failedBatches = 0;
    let done = 0;
    let startedAt = new Date().toISOString();
    const noteArrived = async (documentIds: string[]) => {
      // What was sent since the server was asked has another revision now.
      const manifest =
        unsent.length > 0
          ? await this.readManifest(projectKey)
          : server.manifest;
      for (const id of this.findUnsaved(manifest, documentIds)) {
        arrived.delete(id);
        missing.add(id);
      }
      await this.planner.confirm({ ...server, manifest }, arrived, startedAt);
      arrived.clear();
      startedAt = new Date().toISOString();
    };

    // Sequential batches: a few documents at a time, the tree in the first.
    await forEachSequential(chunk(unsent, UPLOAD_CONCURRENCY), async batch => {
      if (failedBatches === MAX_FAILED_BATCHES) return;
      onProgress?.(
        this.text('sendingDocuments', { done, total: unsent.length })
      );
      const digests = await this.sendBatch(batch, names);
      for (const [id, digest] of digests) {
        arrived.set(id, digest);
        missing.delete(id);
      }
      failedBatches = digests.size > 0 ? 0 : failedBatches + 1;
      // Rejects when nothing arrived because the server is gone.
      if (failedBatches > 0) await this.findOnServer(projectKey);
      done += batch.length;
      if (done % CHECKPOINT_INTERVAL === 0) {
        await noteArrived([...arrived.keys()]);
      }
    });

    await noteArrived([...names.keys()]);
    return [...names].filter(([id]) => missing.has(id)).map(([, name]) => name);
  }

  /** What the server has of each document. Rejects when it doesn't say. */
  private async readManifest(
    projectKey: string
  ): Promise<DocumentSyncManifest> {
    const [username, slug] = projectKey.split('/');
    const manifest = await this.manifest.getManifest(username, slug);
    // Then nobody knows, and nothing may be noted as safe.
    if (!manifest) throw new Error(`No sync manifest for ${projectKey}`);
    return manifest;
  }

  /**
   * Which of these documents the server has only in its memory, because it
   * could not store them. It answers with them until it restarts.
   */
  private findUnsaved(
    manifest: DocumentSyncManifest,
    documentIds: string[]
  ): string[] {
    // Servers before this list can't tell: that goes by what arrived.
    const unsaved = new Set(manifest.unsaved);
    return documentIds.filter(id => unsaved.has(serverDocumentId(id)));
  }

  /**
   * The chapters and entries on this device of which the server may lack
   * something, by name, without the chapters that are open.
   */
  private async findDoubtful(
    projectKey: string,
    server: ServerProject
  ): Promise<Map<string, string>> {
    const [, ...documents] = await this.listDocuments(projectKey);
    const names = new Map(documents);
    for (const id of this.documents.getConnectedDocumentIds()) names.delete(id);
    const doubtful = await this.planner.findDoubtful([...names.keys()], server);
    return this.onlyStored(new Map(doubtful.map(id => [id, names.get(id)!])));
  }

  /** Resolves to the digests of those documents that the server holds now. */
  private async sendBatch(
    ids: string[],
    names: ReadonlyMap<string, string>
  ): Promise<Map<string, string>> {
    const isEntry = (id: string) => id.startsWith('worldbuilding:');
    const [entries, others] = await Promise.all([
      this.documents.syncWorldbuildingToServerBatch(
        ids.filter(isEntry),
        undefined,
        undefined,
        undefined,
        names
      ),
      this.documents.syncDocumentsToServer(ids.filter(id => !isEntry(id))),
    ]);
    return new Map([...entries.digests, ...others.digests]);
  }

  /** Upload the files only this device has, and name those that are left. */
  private async sendFiles(projectKey: string): Promise<string[]> {
    const { items } = await this.media.checkSyncStatus(projectKey);
    // A cover that waits is named already, and not sent like other files.
    const waiting = this.projectSync.getSyncState(projectKey)().pendingUploads;
    const files = items.filter(
      item =>
        item.status === 'local-only' &&
        !waiting.includes(item.mediaId) &&
        !isPublishedFile(item)
    );
    let count = files.length;
    let full = false;
    // Sequential: uploads go out one at a time, until the storage is full.
    await forEachSequential(files, async ({ mediaId }) => {
      if (full) return;
      try {
        await this.media.uploadToServer(projectKey, mediaId);
        count--;
      } catch (error) {
        full = error instanceof MediaQuotaExceededError;
      }
    });
    if (count === 0) return [];
    return [this.text(full ? 'filesStorageFull' : 'files', { count })];
  }

  /** The parts of the project record that wait, once its state is loaded. */
  private unsentDetails(projectKey: string): string[] {
    const state = this.projectSync.getSyncState(projectKey)();
    return [
      ...(state.pendingMetadata ? [this.text('details')] : []),
      ...(state.pendingUploads.length > 0 ? [this.text('cover')] : []),
    ];
  }

  /** The project's documents on this device, by name. The tree comes first. */
  private async storedDocuments(
    projectKey: string
  ): Promise<Map<string, string>> {
    return this.onlyStored(await this.listDocuments(projectKey));
  }

  /**
   * The project's documents with the writer's names for them, whether or not
   * they're on this device: the tree first, then the chapters and entries,
   * those in the Trash too. None when this device doesn't have the tree.
   */
  private async listDocuments(
    projectKey: string
  ): Promise<Map<string, string>> {
    const address = projectKey.replace('/', ':');
    const tree = `${address}:elements`;
    if (!(await this.isStored(tree))) return new Map();

    const documents = new Map([[tree, this.text('tree')]]);
    for (const { id, type, name } of await this.readElements(tree)) {
      if (type === ElementType.Item) {
        documents.set(`${address}:${id}`, name);
      } else if (type === ElementType.Worldbuilding) {
        documents.set(`worldbuilding:${address}:${id}`, name);
      }
    }
    return documents;
  }

  private async onlyStored(
    documents: ReadonlyMap<string, string>
  ): Promise<Map<string, string>> {
    const all = [...documents];
    const stored = await Promise.all(all.map(([id]) => this.isStored(id)));
    return new Map(all.filter((_, i) => stored[i]));
  }

  private isStored(documentId: string): Promise<boolean> {
    return this.documentStorage.isStored(
      this.storageContext.prefixDocumentId(documentId)
    );
  }

  private async readElements(treeId: string): Promise<Element[]> {
    return elementsIncludingTrash(await this.readTree(treeId));
  }

  private async readTree(treeId: string): Promise<Y.Doc> {
    const doc = new Y.Doc();
    const stored = await this.documentStorage.openBriefly(
      this.storageContext.prefixDocumentId(treeId),
      doc
    );
    await stored.close();
    return doc;
  }

  private text(key: string, params?: Record<string, unknown>): string {
    return this.transloco.translate(`dialogs.projectUpload.${key}`, params);
  }
}
