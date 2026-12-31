import { inject, Injectable } from '@angular/core';
import {
  firstResultSequential,
  forEachSequential,
  mapSequential,
} from '@inkweld/async';
import { type Element } from '@inkweld/index';
import { elementsIncludingTrash } from '@models/trash';
import { LoggerService } from '@services/core/logger.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { LocalProjectService } from '@services/local/local-project.service';
import {
  LocalSnapshotService,
  snapshotElementId,
  snapshotUuid,
  type StoredSnapshot,
} from '@services/local/local-snapshot.service';
import {
  LocalStorageService,
  type MediaInfo,
} from '@services/local/local-storage.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import {
  knownMediaType,
  resolveMediaType,
} from '@services/project/archive-media';
import { yjsStateDigest } from '@utils/yjs-state-digest';
import * as Y from 'yjs';

import { CloudSyncAttemptsService } from './cloud-sync-attempts.service';
import { type SyncFailure, type SyncPart } from './cloud-sync-failures';
import {
  elementsPath,
  mediaIndexPath,
  mediaPath,
  type ParsedRemotePath,
  parseRemotePath,
  projectFolder,
  projectJsonPath,
  projectKeyOf,
  type RemotePathKind,
  savedFilesPath,
  snapshotPath,
  snapshotsFolder,
  syncCompletePath,
} from './cloud-sync-layout';
import { CLOUD_SYNC_ORIGIN } from './cloud-sync-origin';
import {
  type CloudFileRecord,
  CloudSyncStateService,
} from './cloud-sync-state.service';
import { elementDocument } from './element-document';
import {
  ADOPTED_ID_PREFIX,
  isOfAnotherProject,
  OtherProjectError,
} from './project-origin';
import {
  RemoteConflictError,
  type RemoteFile,
  RemoteFileError,
  type RemoteFileInfo,
  RemoteFileNotFoundError,
  type RemoteStore,
} from './remote-store.interface';
import { type AcquiredDoc, YDocAccessService } from './ydoc-access.service';

export { CLOUD_SYNC_ORIGIN };

interface RemoteMediaDetails {
  mimeType: string;
  size: number;
  filename?: string;
  createdAt: string;
}

/** Remote media index: everything needed to recreate a Blob locally */
export interface RemoteMediaIndex {
  version: 1;
  items: Record<string, RemoteMediaDetails>;
}

/** One version-history entry as stored remotely */
interface RemoteSnapshotJson {
  version: 1;
  snapshotId: string;
  documentId: string;
  name: string;
  description?: string;
  xmlContent: string;
  worldbuildingData?: Record<string, unknown>;
  wordCount?: number;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

/** Whether this device knows a file's type or name, and the media index doesn't */
function completes(item: MediaInfo, entry: RemoteMediaDetails): boolean {
  return (
    (!!knownMediaType(item.mimeType) && !knownMediaType(entry.mimeType)) ||
    (!!item.filename && !entry.filename)
  );
}

function toRemoteSnapshot(
  snapshotId: string,
  snap: StoredSnapshot
): RemoteSnapshotJson {
  return {
    version: 1,
    snapshotId,
    documentId: snap.documentId,
    name: snap.name,
    description: snap.description,
    xmlContent: snap.xmlContent,
    worldbuildingData: snap.worldbuildingData,
    wordCount: snap.wordCount,
    metadata: snap.metadata,
    createdAt: snap.createdAt,
  };
}

/** Parsed remote paths of one kind that belong to the given project */
function remoteEntriesOfKind(
  files: Map<string, RemoteFileInfo>,
  username: string,
  slug: string,
  kind: RemotePathKind
): (ParsedRemotePath & { path: string })[] {
  const out: (ParsedRemotePath & { path: string })[] = [];
  for (const path of files.keys()) {
    const parsed = parseRemotePath(path);
    if (
      parsed?.kind === kind &&
      parsed.username === username &&
      parsed.slug === slug &&
      parsed.id
    ) {
      out.push({ ...parsed, path });
    }
  }
  return out;
}

/** Everything a per-project sync step needs, bundled to keep signatures short */
interface ProjectSyncContext {
  store: RemoteStore;
  username: string;
  slug: string;
  files: Map<string, RemoteFileInfo>;
  summary: ProjectSyncSummary;
  /** When the project list in the cloud got its entry, unless it's deleted */
  listedAt: string | undefined;
  /** The files and versions that are both here and in the cloud by now */
  savedIds: string[];
}

/** Looks at what the cloud has of a document before it's merged with the copy */
type RemoteCheck = (
  record: CloudFileRecord | null,
  /** Missing when the cloud has no file for the document */
  update?: Uint8Array
) => void;

/** Remote project.json */
interface RemoteProjectJson {
  version: 1;
  id: string;
  slug: string;
  title: string;
  description?: string | null;
  createdDate: string;
  updatedDate: string;
}

/** A JSON file of the cloud storage, or null if it is damaged */
function parseJson<T>(file: RemoteFile): Partial<T> | null {
  try {
    return JSON.parse(new TextDecoder().decode(file.content)) as Partial<T>;
  } catch {
    return null;
  }
}

function parseProjectJson(file: RemoteFile): RemoteProjectJson | null {
  const parsed = parseJson<RemoteProjectJson>(file);
  return typeof parsed?.title === 'string' &&
    typeof parsed.updatedDate === 'string'
    ? (parsed as RemoteProjectJson)
    : null;
}

function projectDigest(p: RemoteProjectJson): string {
  return JSON.stringify([p.title, p.description ?? null, p.updatedDate]);
}

/**
 * Whether one version of project.json replaces another: the later one, and of
 * two with the same date the same one on every device.
 */
function replaces(a: RemoteProjectJson, b: RemoteProjectJson): boolean {
  return a.updatedDate === b.updatedDate
    ? projectDigest(a) > projectDigest(b)
    : a.updatedDate > b.updatedDate;
}

export interface ProjectSyncSummary {
  projectKey: string;
  pushed: number;
  pulled: number;
  /** What the sync went on without */
  failures: SyncFailure[];
  /**
   * Cover media id read from the project's elements doc, for the manifest.
   * Empty when the cover was removed.
   */
  coverMediaId?: string;
  title: string;
  description?: string;
  updatedAt: string;
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCodePoint(b);
  return btoa(binary);
}

function stateVectorDigest(doc: Y.Doc): string {
  return base64(Y.encodeStateVector(doc));
}

/** The state vector that a record holds. Empty if it can't be read. */
function recordedState(record: CloudFileRecord | null): Map<number, number> {
  if (!record) return new Map();
  try {
    return Y.decodeStateVector(
      Uint8Array.from(atob(record.localDigest), c => c.codePointAt(0)!)
    );
  } catch {
    return new Map();
  }
}

/**
 * Whether the doc lacks state this device already recorded as synced. Local
 * edits only ever add to a state vector, so a clock below the recorded one
 * means the local copy was lost (project downloaded again) or loaded stale
 * (an editor that read IndexedDB before a pull was flushed). Either way the
 * remote has to be read again even though its version has not moved.
 */
function lacksRecordedState(
  doc: Y.Doc,
  record: CloudFileRecord | null
): boolean {
  const local = Y.decodeStateVector(Y.encodeStateVector(doc));
  for (const [client, clock] of recordedState(record)) {
    if ((local.get(client) ?? 0) < clock) return true;
  }
  return false;
}

/**
 * The state digest of the document an update on its own produces, or null if
 * the update is damaged. A cloud storage can hold empty or cut-off files.
 */
function updateDigest(update: Uint8Array): string | null {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, update);
    return yjsStateDigest(doc);
  } catch {
    return null;
  } finally {
    doc.destroy();
  }
}

/**
 * The condition for replacing a file, so that an upload never takes the place
 * of one that this device hasn't seen.
 */
function basedOn(
  remote: RemoteFileInfo | undefined,
  version: string
): { ifVersion: string } | undefined {
  if (!remote) return { ifVersion: '' };
  // A server behind some proxies doesn't tell the version
  return version ? { ifVersion: version } : undefined;
}

function isEmptyDoc(doc: Y.Doc): boolean {
  return doc.store.clients.size === 0;
}

/**
 * Mirrors one project between local storage and the remote folder.
 *
 * Yjs docs: pull when the remote version tag moved since we last looked,
 * merge with `Y.applyUpdate`, then push the full state whenever the local
 * state, deletions included, differs from what the remote holds. Media: content-addressed,
 * so it is a set difference in both directions. project.json: last writer
 * wins by `updatedDate`.
 *
 * A file that fails while the storage works is left out and named in the
 * summary, and the rest goes on ({@link CloudSyncAttemptsService}).
 */
@Injectable({
  providedIn: 'root',
})
export class CloudProjectMirrorService {
  private readonly state = inject(CloudSyncStateService);
  private readonly attempts = inject(CloudSyncAttemptsService);
  private readonly docs = inject(YDocAccessService);
  private readonly localProjects = inject(LocalProjectService);
  private readonly media = inject(LocalStorageService);
  private readonly mediaSync = inject(MediaSyncService);
  private readonly snapshots = inject(LocalSnapshotService);
  private readonly storageContext = inject(StorageContextService);
  private readonly logger = inject(LoggerService);

  /**
   * Full two-way sync of a project. `remoteFiles` lets the caller pass a
   * listing it already has (e.g. one recursive list of /projects). `listedAt`
   * says when the project list in the cloud got its entry for the address.
   *
   * Throws an {@link OtherProjectError} before anything is exchanged when the
   * cloud has another project at the address.
   */
  async syncProject(
    store: RemoteStore,
    username: string,
    slug: string,
    remoteFiles?: Map<string, RemoteFileInfo>,
    listedAt?: string
  ): Promise<ProjectSyncSummary> {
    const projectKey = projectKeyOf(username, slug);
    // Until this pass finishes, the project counts as not fully synced (the
    // move to a server waits for that): a pass that fails part-way, after
    // pulling new elements but not their documents, leaves no marker
    const completePath = syncCompletePath(username, slug);
    await this.state.delete(completePath);
    const files =
      remoteFiles ??
      this.indexFiles(
        await store.list(projectFolder(username, slug), { recursive: true })
      );
    const summary: ProjectSyncSummary = {
      projectKey,
      pushed: 0,
      pulled: 0,
      failures: [],
      title: '',
      updatedAt: new Date().toISOString(),
    };
    const ctx: ProjectSyncContext = {
      store,
      username,
      slug,
      files,
      summary,
      listedAt,
      savedIds: [],
    };

    // 1. Elements doc first: it tells us which documents exist
    const shownCover = this.localProjects.getProject(
      username,
      slug
    )?.coverImage;
    const elementList = await this.syncElements(ctx);

    // 2. Prose documents and worldbuilding docs
    // Sequential: remote stores are rate limited and updates are ordered.
    await forEachSequential(elementList, element =>
      this.syncElementDoc(ctx, element)
    );

    // 3. Media blobs
    await this.syncPart(
      ctx,
      { path: mediaIndexPath(username, slug), kind: 'allFiles' },
      () => this.syncMedia(ctx)
    );

    // 3b. Version history (immutable snapshots, set difference each way)
    await this.syncPart(
      ctx,
      { path: snapshotsFolder(username, slug), kind: 'allSnapshots' },
      () => this.syncSnapshots(ctx)
    );
    await this.noteSavedFiles(ctx);

    // 4. Project metadata, and the cover now that its image is here
    this.takeOverCover(username, slug, summary.coverMediaId, shownCover);
    await this.syncPart(
      ctx,
      { path: projectJsonPath(username, slug), kind: 'details' },
      () => this.syncProjectJson(ctx)
    );
    const project = this.localProjects.getProject(username, slug);
    summary.title = project?.title ?? slug;
    summary.description = project?.description ?? undefined;
    summary.updatedAt = project?.updatedDate ?? summary.updatedAt;

    // What couldn't be uploaded is here, so it doesn't matter for the marker
    if (summary.failures.every(failure => failure.isUpload)) {
      await this.state.set({
        path: completePath,
        remoteVersion: '',
        localDigest: '',
        syncedAt: new Date().toISOString(),
      });
    }
    return summary;
  }

  /** Sync one part of a project. If only it fails, the rest goes on. */
  private async syncPart(
    { store, summary }: ProjectSyncContext,
    part: SyncPart,
    step: () => Promise<unknown>
  ): Promise<void> {
    const failure = await this.attempts.attempt(store, part, step);
    if (failure) summary.failures.push(failure);
  }

  /** So that a later look at the files here finds those that are only here */
  private async noteSavedFiles({
    username,
    slug,
    savedIds,
  }: ProjectSyncContext): Promise<void> {
    const path = savedFilesPath(username, slug);
    const noted = (await this.state.get(path))?.savedIds;
    if (noted?.join() === savedIds.join()) return;
    await this.state.set({
      path,
      remoteVersion: '',
      localDigest: '',
      savedIds,
      syncedAt: new Date().toISOString(),
    });
  }

  /** Whether this device has ever synced a project with the cloud */
  async isKnownToCloud(username: string, slug: string): Promise<boolean> {
    return (await this.state.get(elementsPath(username, slug))) !== null;
  }

  /** Delete a project's remote folder and forget our records for it */
  async deleteRemoteProject(
    store: RemoteStore,
    username: string,
    slug: string
  ): Promise<void> {
    await store.delete(projectFolder(username, slug));
    await this.state.deleteByPrefix(`${projectFolder(username, slug)}/`);
  }

  /**
   * Download only the cover image of a project that is not activated on this
   * device, so its card renders. Returns true when a blob was stored.
   */
  async pullCover(
    store: RemoteStore,
    username: string,
    slug: string,
    coverMediaId: string
  ): Promise<boolean> {
    const projectKey = projectKeyOf(username, slug);
    if (await this.media.hasMedia(projectKey, coverMediaId)) return false;
    try {
      const file = await store.get(mediaPath(username, slug, coverMediaId));
      const index = await this.readMediaIndex(store, username, slug);
      await this.saveRemoteMedia(
        projectKey,
        coverMediaId,
        file,
        index.items[coverMediaId]
      );
      this.mediaSync.mediaSyncVersion.update(v => v + 1);
      return true;
    } catch (error) {
      if (error instanceof RemoteFileNotFoundError) return false;
      throw error;
    }
  }

  indexFiles(list: RemoteFileInfo[]): Map<string, RemoteFileInfo> {
    return new Map(list.map(f => [f.path, f]));
  }

  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Sync the elements doc and return its element list. What is in the Trash is
   * on it too: restored on a device without its document, it would be empty.
   */
  private async syncElements(ctx: ProjectSyncContext): Promise<Element[]> {
    const { username, slug, summary } = ctx;
    const path = elementsPath(username, slug);
    let list: Element[] = [];
    await this.syncPart(ctx, { path, kind: 'tree' }, async () => {
      const elements = await this.docs.acquireElements(username, slug);
      try {
        await this.syncYDoc(ctx, path, elements, (record, update) =>
          this.requireSameProject(ctx, elements.doc, record, update)
        );
        const meta = elements.doc.getMap<string>('projectMeta');
        summary.coverMediaId = meta.get('coverMediaId') ?? undefined;
      } finally {
        list = elementsIncludingTrash(elements.doc);
        await elements.release();
      }
    });
    return list;
  }

  /**
   * The elements tell which project a folder belongs to. If this device hasn't
   * synced since the project was deleted elsewhere, another one can be at its
   * address by now. Merged, the two would be one for good, on every device.
   */
  private requireSameProject(
    { username, slug, listedAt = '' }: ProjectSyncContext,
    doc: Y.Doc,
    record: CloudFileRecord | null,
    update: Uint8Array | undefined
  ): void {
    const project = this.localProjects.getProject(username, slug);
    let isOther: boolean;
    if (update) {
      // What was written into one that came from the cloud, before it was
      // downloaded, belongs to it
      const isUnread = !record && project?.id.startsWith(ADOPTED_ID_PREFIX);
      const recorded = recordedState(record).keys();
      isOther = !isUnread && isOfAnotherProject(doc, recorded, update);
    } else {
      // Listed after everything that is known here: another device is about to
      // upload a new project, which must not find the old one in its place
      isOther =
        !!record &&
        !isEmptyDoc(doc) &&
        listedAt > record.syncedAt &&
        listedAt > (project?.updatedDate ?? '');
    }
    if (isOther) throw new OtherProjectError(projectKeyOf(username, slug));
  }

  private syncElementDoc(
    ctx: ProjectSyncContext,
    element: Element
  ): Promise<void> {
    const { username, slug } = ctx;
    const document = elementDocument(this.docs, username, slug, element);
    if (!document) return Promise.resolve();
    const { path, exists, acquire } = document;
    return this.syncPart(ctx, { path, kind: 'text', name: element.name }, () =>
      this.syncOptionalDoc(ctx, path, exists, acquire)
    );
  }

  /**
   * Sync a doc that may not exist on either side yet. Avoids creating an
   * empty local database when neither side has content.
   */
  private async syncOptionalDoc(
    ctx: ProjectSyncContext,
    path: string,
    existsLocally: () => Promise<boolean>,
    acquire: () => Promise<AcquiredDoc>
  ): Promise<void> {
    const remote = ctx.files.get(path);
    if (!remote && !(await existsLocally())) return;
    const acquired = await acquire();
    try {
      await this.syncYDoc(ctx, path, acquired);
    } finally {
      await acquired.release();
    }
  }

  private async syncYDoc(
    ctx: ProjectSyncContext,
    path: string,
    acquired: AcquiredDoc,
    check?: RemoteCheck
  ): Promise<void> {
    await this.retryOnConflict(ctx, path, () =>
      this.exchangeYDoc(ctx, path, acquired, check)
    );
  }

  /**
   * Run a step that reads a file and uploads it. Another device can upload the
   * same file after the files were listed: then the step reads it again.
   */
  private async retryOnConflict(
    ctx: ProjectSyncContext,
    path: string,
    step: () => Promise<void>
  ): Promise<void> {
    // Sequential: each retry merges what that device uploaded.
    const done = await firstResultSequential([1, 2, 3], async () => {
      try {
        await step();
        return true;
      } catch (error) {
        if (!(error instanceof RemoteConflictError)) throw error;
        const current = await ctx.store.stat(path);
        // Deleted, perhaps with its project. The next sync finds out.
        if (!current) throw new RemoteFileNotFoundError(path);
        ctx.files.set(path, current);
        return undefined;
      }
    });
    if (!done) throw new RemoteConflictError(path);
  }

  private async exchangeYDoc(
    ctx: ProjectSyncContext,
    path: string,
    acquired: AcquiredDoc,
    check?: RemoteCheck
  ): Promise<void> {
    const { store, files, summary } = ctx;
    const { doc } = acquired;
    const record = await this.state.get(path);
    const remote = files.get(path);
    let remoteVersion = record?.remoteVersion ?? '';
    let remoteDigest = record?.snapshotDigest ?? null;

    if (!remote) check?.(record);
    const stale = lacksRecordedState(doc, record);
    if (remote && (remote.version !== record?.remoteVersion || stale)) {
      const file = await store.get(path);
      remoteDigest = await this.mergeRemote(file, acquired, summary, update =>
        check?.(record, update)
      );
      // Some proxies hide the version of a download, but not that of a listing
      remoteVersion = file.version || remote.version;
    }

    // A state vector misses deletions, so compare snapshots. A record from an
    // older version has no snapshot digest: the document is pushed once more,
    // which also delivers any deletion that version left behind.
    const snapshotDigest = yjsStateDigest(doc);
    const remoteHasEverything = !!remote && remoteDigest === snapshotDigest;

    if (!remoteHasEverything && !isEmptyDoc(doc)) {
      const info = await this.attempts.upload(
        store,
        path,
        Y.encodeStateAsUpdate(doc),
        basedOn(remote, remoteVersion)
      );
      remoteVersion = info.version;
      files.set(path, info);
      summary.pushed++;
    } else if (!remote && isEmptyDoc(doc)) {
      return;
    }

    await this.state.set({
      path,
      remoteVersion,
      localDigest: stateVectorDigest(doc),
      snapshotDigest,
      syncedAt: new Date().toISOString(),
    });
  }

  /**
   * Merge a file into the document. Returns the digest of what the file holds,
   * or null if it is damaged: what this device has then takes its place.
   */
  private async mergeRemote(
    file: RemoteFile,
    acquired: AcquiredDoc,
    summary: ProjectSyncSummary,
    check: (update: Uint8Array) => void
  ): Promise<string | null> {
    const { doc } = acquired;
    const digest = updateDigest(file.content);
    if (digest === null) {
      if (isEmptyDoc(doc)) throw new RemoteFileError(file.path, 'damaged');
      this.logger.warn('CloudSync', `Replacing damaged file ${file.path}`);
      return null;
    }
    check(file.content);
    const before = yjsStateDigest(doc);
    Y.applyUpdate(doc, file.content, CLOUD_SYNC_ORIGIN);
    if (yjsStateDigest(doc) !== before) {
      await acquired.flush();
      summary.pulled++;
    }
    return digest;
  }

  private async syncMedia(ctx: ProjectSyncContext): Promise<void> {
    const { store, username, slug, files } = ctx;
    const index = await this.readMediaIndex(store, username, slug);
    const local = await this.describeLocalMedia(
      projectKeyOf(username, slug),
      index
    );
    const remoteIds = new Set(
      remoteEntriesOfKind(files, username, slug, 'media').map(p => p.id!)
    );

    const indexChanged = await this.uploadLocalOnlyMedia(
      ctx,
      local,
      remoteIds,
      index
    );

    const localIds = new Set(local.map(m => m.mediaId));
    const downloaded = await this.downloadRemoteOnlyMedia(
      ctx,
      [...remoteIds].filter(id => !localIds.has(id)),
      index
    );
    if (downloaded > 0) {
      this.mediaSync.mediaSyncVersion.update(v => v + 1);
    }

    if (indexChanged) {
      const info = await this.attempts.upload(
        store,
        mediaIndexPath(username, slug),
        JSON.stringify(index)
      );
      files.set(info.path, info);
    }
  }

  private mediaPart(
    { username, slug, summary }: ProjectSyncContext,
    mediaId: string,
    filename: string | undefined
  ): SyncPart {
    const path = mediaPath(username, slug, mediaId);
    return mediaId === summary.coverMediaId
      ? { path, kind: 'cover' }
      : { path, kind: 'file', name: filename };
  }

  /**
   * The project's media on this device. A file can arrive before the index that
   * describes it: it gets its type and name now, if they are known by now.
   */
  private async describeLocalMedia(
    projectKey: string,
    index: RemoteMediaIndex
  ): Promise<MediaInfo[]> {
    // Another profile can have a project at the same address
    const profileId = this.storageContext.getActiveConfig()?.id;
    const local = await this.media.listMedia(projectKey);
    let changed = false;
    // Sequential: every file is read and stored as a whole.
    const described = await mapSequential(local, async item => {
      const entry = index.items[item.mediaId];
      const filename = item.filename ?? entry?.filename;
      const hasType = !!knownMediaType(item.mimeType);
      if (hasType && filename === item.filename) return item;
      const blob = await this.media.getMedia(projectKey, item.mediaId);
      if (!blob) return item;
      const mimeType = hasType
        ? item.mimeType
        : await resolveMediaType(
            { mimeType: entry?.mimeType ?? '', archivePath: '', filename },
            blob
          );
      if (mimeType === item.mimeType && filename === item.filename) return item;
      if (this.storageContext.getActiveConfig()?.id !== profileId) return item;
      await this.media.saveMedia(
        projectKey,
        item.mediaId,
        new Blob([blob], { type: mimeType }),
        filename,
        item.generation,
        item.createdAt
      );
      changed = true;
      return { ...item, mimeType, filename };
    });
    if (changed) this.mediaSync.mediaSyncVersion.update(v => v + 1);
    return described;
  }

  /** Upload media the remote lacks; also complete the index. Returns whether the index changed. */
  private async uploadLocalOnlyMedia(
    ctx: ProjectSyncContext,
    local: MediaInfo[],
    remoteIds: Set<string>,
    index: RemoteMediaIndex
  ): Promise<boolean> {
    let indexChanged = false;
    // Sequential: uploads to the remote store are rate limited and the index
    // is updated as we go.
    await forEachSequential(local, async item => {
      const alreadyRemote = remoteIds.has(item.mediaId);
      if (!alreadyRemote && !(await this.uploadMedia(ctx, item))) return;
      ctx.savedIds.push(item.mediaId);
      const entry = index.items[item.mediaId];
      if (!alreadyRemote || !entry || completes(item, entry)) {
        index.items[item.mediaId] = {
          mimeType: item.mimeType,
          size: item.size,
          filename: item.filename,
          createdAt: entry?.createdAt ?? item.createdAt,
        };
        indexChanged = true;
      }
    });
    return indexChanged;
  }

  /** Returns whether the remote has the file now */
  private async uploadMedia(
    ctx: ProjectSyncContext,
    { mediaId, filename }: MediaInfo
  ): Promise<boolean> {
    const { store, username, slug, files, summary } = ctx;
    const part = this.mediaPart(ctx, mediaId, filename);
    let isUploaded = false;
    await this.syncPart(ctx, part, async () => {
      const blob = await this.media.getMedia(
        projectKeyOf(username, slug),
        mediaId
      );
      if (!blob) return;
      const info = await this.attempts.upload(
        store,
        part.path,
        new Uint8Array(await blob.arrayBuffer())
      );
      files.set(info.path, info);
      summary.pushed++;
      isUploaded = true;
    });
    return isUploaded;
  }

  /** Download media only the remote has. Returns how many were stored. */
  private async downloadRemoteOnlyMedia(
    ctx: ProjectSyncContext,
    mediaIds: string[],
    index: RemoteMediaIndex
  ): Promise<number> {
    const { store, username, slug, summary } = ctx;
    const projectKey = projectKeyOf(username, slug);
    let downloaded = 0;
    // Sequential: downloads from the remote store are rate limited.
    await forEachSequential(mediaIds, async mediaId => {
      const entry = index.items[mediaId];
      const part = this.mediaPart(ctx, mediaId, entry?.filename);
      await this.syncPart(ctx, { ...part, isDownload: true }, async () => {
        const file = await this.getIfPresent(store, part.path);
        if (!file) return;
        await this.saveRemoteMedia(projectKey, mediaId, file, entry);
        ctx.savedIds.push(mediaId);
        downloaded++;
        summary.pulled++;
      });
    });
    return downloaded;
  }

  private async getIfPresent(
    store: RemoteStore,
    path: string
  ): Promise<RemoteFile | null> {
    try {
      return await store.get(path);
    } catch (error) {
      if (error instanceof RemoteFileNotFoundError) return null;
      throw error;
    }
  }

  /** Files are uploaded before the index, so it can still lack this one */
  private async saveRemoteMedia(
    projectKey: string,
    mediaId: string,
    file: RemoteFile,
    entry: RemoteMediaDetails | undefined
  ): Promise<void> {
    const profileId = this.storageContext.getActiveConfig()?.id;
    const blob = new Blob([file.content as BlobPart]);
    const type = await resolveMediaType(
      {
        mimeType: entry?.mimeType ?? '',
        archivePath: file.path,
        filename: entry?.filename,
      },
      blob
    );
    // Another profile can have a project at the same address
    if (this.storageContext.getActiveConfig()?.id !== profileId) return;
    await this.media.saveMedia(
      projectKey,
      mediaId,
      new Blob([blob], { type }),
      entry?.filename
    );
  }

  /**
   * Snapshots are immutable once created and keyed by a UUID, so mirroring
   * is a set difference in both directions. Deletions are not propagated
   * yet; a snapshot removed on one device stays on the others.
   */
  private async syncSnapshots(ctx: ProjectSyncContext): Promise<void> {
    const { store, username, slug, files, summary } = ctx;
    const projectKey = projectKeyOf(username, slug);
    const local = await this.snapshots.listIdsForProject(projectKey);
    const localIds = new Map(local.map(id => [snapshotUuid(id), id] as const));
    const remotePaths = new Map(
      remoteEntriesOfKind(files, username, slug, 'snapshot').map(
        p => [p.snapshotId!, p.path] as const
      )
    );

    // Sequential: remote uploads are rate limited, and pushes finish before
    // pulls start.
    await forEachSequential(localIds, async ([snapshotId, id]) => {
      if (remotePaths.has(snapshotId)) {
        ctx.savedIds.push(snapshotId);
        return;
      }
      const snap = await this.snapshots.getSnapshotById(id);
      if (!snap) return;
      const path = snapshotPath(
        username,
        slug,
        snapshotElementId(snap.documentId),
        snapshotId
      );
      await this.syncPart(ctx, { path, kind: 'snapshot' }, async () => {
        const info = await this.attempts.upload(
          store,
          path,
          JSON.stringify(toRemoteSnapshot(snapshotId, snap))
        );
        files.set(info.path, info);
        ctx.savedIds.push(snapshotId);
        summary.pushed++;
      });
    });

    await forEachSequential(remotePaths, async ([snapshotId, path]) => {
      if (localIds.has(snapshotId)) return;
      const part: SyncPart = { path, kind: 'snapshot', isDownload: true };
      await this.syncPart(ctx, part, async () => {
        const parsed = await this.readRemoteSnapshot(store, path);
        if (!parsed) return;
        await this.snapshots.importSnapshot(
          projectKey,
          {
            documentId: parsed.documentId,
            name: parsed.name,
            description: parsed.description,
            xmlContent: parsed.xmlContent ?? '',
            worldbuildingData: parsed.worldbuildingData,
            wordCount: parsed.wordCount,
            metadata: parsed.metadata,
            createdAt: parsed.createdAt,
          },
          { snapshotId }
        );
        ctx.savedIds.push(snapshotId);
        summary.pulled++;
      });
    });
  }

  /** Download and validate one snapshot file; null when missing or unreadable */
  private async readRemoteSnapshot(
    store: RemoteStore,
    path: string
  ): Promise<RemoteSnapshotJson | null> {
    const file = await this.getIfPresent(store, path);
    if (!file) return null;
    const parsed = parseJson<RemoteSnapshotJson>(file);
    if (
      parsed?.version !== 1 ||
      typeof parsed.documentId !== 'string' ||
      typeof parsed.name !== 'string' ||
      typeof parsed.createdAt !== 'string'
    ) {
      this.logger.warn('CloudSync', `Skipping unreadable snapshot ${path}`);
      return null;
    }
    return parsed as RemoteSnapshotJson;
  }

  private async readMediaIndex(
    store: RemoteStore,
    username: string,
    slug: string
  ): Promise<RemoteMediaIndex> {
    const file = await this.getIfPresent(store, mediaIndexPath(username, slug));
    if (!file) return { version: 1, items: {} };
    const parsed = parseJson<RemoteMediaIndex>(file);
    if (
      parsed?.version === 1 &&
      parsed.items &&
      typeof parsed.items === 'object'
    ) {
      return { version: 1, items: parsed.items };
    }
    this.logger.warn(
      'CloudSync',
      `Unreadable media index for ${username}/${slug}; rebuilding`
    );
    return { version: 1, items: {} };
  }

  /**
   * The bookshelf shows the cover that the project's record names. The shared
   * elements doc says which one that is.
   *
   * @param shownCover - What the record named before the elements doc was read. A
   *   cover that was set since then gets into that doc a moment later.
   */
  private takeOverCover(
    username: string,
    slug: string,
    coverMediaId: string | undefined,
    shownCover: string | null | undefined
  ): void {
    const project = this.localProjects.getProject(username, slug);
    if (!project || coverMediaId === undefined) return;
    if (project.coverImage !== shownCover) return;
    const shownId = shownCover?.replace(/\.[^.]+$/, '') ?? '';
    if (shownId === coverMediaId) return;
    this.localProjects.importProjects([
      { ...project, coverImage: coverMediaId || null },
    ]);
  }

  private syncProjectJson(ctx: ProjectSyncContext): Promise<void> {
    const path = projectJsonPath(ctx.username, ctx.slug);
    return this.retryOnConflict(ctx, path, () =>
      this.exchangeProjectJson(ctx, path)
    );
  }

  private async exchangeProjectJson(
    ctx: ProjectSyncContext,
    path: string
  ): Promise<void> {
    const { store, username, slug, files, summary } = ctx;
    const local = this.localProjects.getProject(username, slug);
    const remoteInfo = files.get(path);
    const record = await this.state.get(path);

    let remote: RemoteProjectJson | null = null;
    let isDamaged = false;
    if (remoteInfo && remoteInfo.version !== record?.remoteVersion) {
      const file = await this.getIfPresent(store, path);
      remote = file && parseProjectJson(file);
      isDamaged = !!file && !remote;
    }

    const own: RemoteProjectJson | null = local && {
      version: 1,
      id: local.id,
      slug: local.slug,
      title: local.title,
      description: local.description ?? null,
      createdDate: local.createdDate,
      updatedDate: local.updatedDate,
    };

    // Remote is newer (or we have no local entry): adopt it
    if (remote && (!own || replaces(remote, own))) {
      // Also when only the date differs: a later change here has to be dated
      // after it
      this.localProjects.importProjects([
        {
          id: local?.id ?? remote.id,
          slug,
          username,
          title: remote.title,
          description: remote.description ?? null,
          coverImage: local?.coverImage ?? null,
          createdDate: local?.createdDate ?? remote.createdDate,
          updatedDate: remote.updatedDate,
        },
      ]);
      if (
        own?.title !== remote.title ||
        own.description !== (remote.description ?? null)
      ) {
        summary.pulled++;
      }
      await this.state.set({
        path,
        remoteVersion: remoteInfo?.version ?? '',
        localDigest: projectDigest(remote),
        syncedAt: new Date().toISOString(),
      });
      return;
    }

    if (!own) return;

    const digest = projectDigest(own);
    // Changed here, or replaced in the cloud by an older version
    const isOutdated =
      isDamaged ||
      (remote ? projectDigest(remote) : record?.localDigest) !== digest;
    if (!remoteInfo || isOutdated) {
      const info = await this.attempts.upload(
        store,
        path,
        JSON.stringify(own, null, 2),
        basedOn(remoteInfo, remoteInfo?.version ?? '')
      );
      files.set(path, info);
      summary.pushed++;
      await this.state.set({
        path,
        remoteVersion: info.version,
        localDigest: digest,
        syncedAt: new Date().toISOString(),
      });
    } else if (remoteInfo.version !== record?.remoteVersion) {
      // The same as here: remembered, or every sync would download it again
      await this.state.set({
        path,
        remoteVersion: remoteInfo.version,
        localDigest: digest,
        syncedAt: new Date().toISOString(),
      });
    }
  }
}
