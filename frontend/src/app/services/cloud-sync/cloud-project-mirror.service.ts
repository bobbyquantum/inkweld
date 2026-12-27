import { inject, Injectable } from '@angular/core';
import {
  firstResultSequential,
  forEachSequential,
  mapSequential,
} from '@inkweld/async';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { elementsIncludingTrash } from '@models/trash';
import { LoggerService } from '@services/core/logger.service';
import { LocalProjectService } from '@services/local/local-project.service';
import {
  LocalSnapshotService,
  snapshotElementId,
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

import {
  documentDocId,
  documentPath,
  elementsPath,
  mediaIndexPath,
  mediaPath,
  type ParsedRemotePath,
  parseRemotePath,
  projectFolder,
  projectJsonPath,
  projectKeyOf,
  type RemotePathKind,
  snapshotPath,
  syncCompletePath,
  worldbuildingDocId,
  worldbuildingPath,
} from './cloud-sync-layout';
import { CLOUD_SYNC_ORIGIN } from './cloud-sync-origin';
import { CloudSyncStateService } from './cloud-sync-state.service';
import {
  RemoteConflictError,
  type RemoteFile,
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

/** Last segment of a local composite snapshot key "projectKey:documentId:snapshotId" */
function snapshotIdOf(compositeId: string): string {
  return compositeId.slice(compositeId.lastIndexOf(':') + 1);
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
}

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

/**
 * Whether the doc lacks state this device already recorded as synced. Local
 * edits only ever add to a state vector, so a clock below the recorded one
 * means the local copy was lost (project downloaded again) or loaded stale
 * (an editor that read IndexedDB before a pull was flushed). Either way the
 * remote has to be read again even though its version has not moved.
 */
function lacksRecordedState(doc: Y.Doc, recordedDigest: string): boolean {
  let recorded: Map<number, number>;
  try {
    recorded = Y.decodeStateVector(
      Uint8Array.from(atob(recordedDigest), c => c.codePointAt(0)!)
    );
  } catch {
    return false;
  }
  const local = Y.decodeStateVector(Y.encodeStateVector(doc));
  for (const [client, clock] of recorded) {
    if ((local.get(client) ?? 0) < clock) return true;
  }
  return false;
}

/** The state digest of the document an update on its own produces. */
function updateDigest(update: Uint8Array): string {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, update);
    return yjsStateDigest(doc);
  } finally {
    doc.destroy();
  }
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
 */
@Injectable({
  providedIn: 'root',
})
export class CloudProjectMirrorService {
  private readonly state = inject(CloudSyncStateService);
  private readonly docs = inject(YDocAccessService);
  private readonly localProjects = inject(LocalProjectService);
  private readonly media = inject(LocalStorageService);
  private readonly mediaSync = inject(MediaSyncService);
  private readonly snapshots = inject(LocalSnapshotService);
  private readonly logger = inject(LoggerService);

  /**
   * Full two-way sync of a project. `remoteFiles` lets the caller pass a
   * listing it already has (e.g. one recursive list of /projects).
   */
  async syncProject(
    store: RemoteStore,
    username: string,
    slug: string,
    remoteFiles?: Map<string, RemoteFileInfo>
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
      title: '',
      updatedAt: new Date().toISOString(),
    };

    // 1. Elements doc first: it tells us which documents exist
    const elementList = await this.syncElements(
      store,
      username,
      slug,
      files,
      summary
    );
    const shownCover = this.localProjects.getProject(
      username,
      slug
    )?.coverImage;

    // 2. Prose documents and worldbuilding docs
    // Sequential: remote stores are rate limited and updates are ordered.
    await forEachSequential(elementList, async element => {
      if (element.type === ElementType.Item) {
        await this.syncOptionalDoc(
          store,
          documentPath(username, slug, element.id),
          () =>
            this.docs.documentExists(documentDocId(username, slug, element.id)),
          () =>
            this.docs.acquireDocument(
              documentDocId(username, slug, element.id)
            ),
          files,
          summary
        );
      } else if (element.type === ElementType.Worldbuilding) {
        const docId = worldbuildingDocId(username, slug, element.id);
        await this.syncOptionalDoc(
          store,
          worldbuildingPath(username, slug, element.id),
          () => this.docs.worldbuildingExists(docId),
          () => this.docs.acquireWorldbuilding(username, slug, element, docId),
          files,
          summary
        );
      }
    });

    // 3. Media blobs
    await this.syncMedia(store, username, slug, files, summary);

    // 3b. Version history (immutable snapshots, set difference each way)
    await this.syncSnapshots(store, username, slug, files, summary);

    // 4. Project metadata, and the cover now that its image is here
    this.takeOverCover(username, slug, summary.coverMediaId, shownCover);
    const project = await this.syncProjectJson(
      store,
      username,
      slug,
      files,
      summary
    );
    summary.title = project?.title ?? slug;
    summary.description = project?.description ?? undefined;
    summary.updatedAt = project?.updatedDate ?? summary.updatedAt;

    await this.state.set({
      path: completePath,
      remoteVersion: '',
      localDigest: '',
      syncedAt: new Date().toISOString(),
    });
    return summary;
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
  private async syncElements(
    store: RemoteStore,
    username: string,
    slug: string,
    files: Map<string, RemoteFileInfo>,
    summary: ProjectSyncSummary
  ): Promise<Element[]> {
    const elements = await this.docs.acquireElements(username, slug);
    try {
      await this.syncYDoc(
        store,
        elementsPath(username, slug),
        elements,
        files,
        summary
      );
      const meta = elements.doc.getMap<string>('projectMeta');
      summary.coverMediaId = meta.get('coverMediaId') ?? undefined;
      return elementsIncludingTrash(elements.doc);
    } finally {
      await elements.release();
    }
  }

  /**
   * Sync a doc that may not exist on either side yet. Avoids creating an
   * empty local database when neither side has content.
   */
  private async syncOptionalDoc(
    store: RemoteStore,
    path: string,
    existsLocally: () => Promise<boolean>,
    acquire: () => Promise<AcquiredDoc>,
    files: Map<string, RemoteFileInfo>,
    summary: ProjectSyncSummary
  ): Promise<void> {
    const remote = files.get(path);
    if (!remote && !(await existsLocally())) return;
    const acquired = await acquire();
    try {
      await this.syncYDoc(store, path, acquired, files, summary);
    } finally {
      await acquired.release();
    }
  }

  private async syncYDoc(
    store: RemoteStore,
    path: string,
    acquired: AcquiredDoc,
    files: Map<string, RemoteFileInfo>,
    summary: ProjectSyncSummary
  ): Promise<void> {
    // Another device can upload the same document after the files were listed.
    // Sequential: each retry merges what that device uploaded.
    const done = await firstResultSequential([1, 2, 3], async () => {
      try {
        await this.exchangeYDoc(store, path, acquired, files, summary);
        return true;
      } catch (error) {
        if (!(error instanceof RemoteConflictError)) throw error;
        const current = await store.stat(path);
        // Deleted, perhaps with its project. The next sync finds out.
        if (!current) throw error;
        files.set(path, current);
        return undefined;
      }
    });
    if (!done) throw new RemoteConflictError(path);
  }

  private async exchangeYDoc(
    store: RemoteStore,
    path: string,
    acquired: AcquiredDoc,
    files: Map<string, RemoteFileInfo>,
    summary: ProjectSyncSummary
  ): Promise<void> {
    const { doc } = acquired;
    const record = await this.state.get(path);
    const remote = files.get(path);
    let remoteVersion = record?.remoteVersion ?? '';
    let remoteDigest: string | null = null;

    const stale = !!record && lacksRecordedState(doc, record.localDigest);
    if (remote && (remote.version !== record?.remoteVersion || stale)) {
      const file = await store.get(path);
      remoteDigest = updateDigest(file.content);
      const before = yjsStateDigest(doc);
      Y.applyUpdate(doc, file.content, CLOUD_SYNC_ORIGIN);
      if (yjsStateDigest(doc) !== before) {
        await acquired.flush();
        summary.pulled++;
      }
      remoteVersion = file.version;
    }

    // A state vector misses deletions, so compare snapshots. A record from an
    // older version has no snapshot digest: the document is pushed once more,
    // which also delivers any deletion that version left behind.
    const snapshotDigest = yjsStateDigest(doc);
    const remoteHasEverything = remoteDigest
      ? remoteDigest === snapshotDigest
      : !!remote && record?.snapshotDigest === snapshotDigest;

    if (!remoteHasEverything && !isEmptyDoc(doc)) {
      const info = await store.put(
        path,
        Y.encodeStateAsUpdate(doc),
        remote && remoteVersion ? { ifVersion: remoteVersion } : undefined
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

  private async syncMedia(
    store: RemoteStore,
    username: string,
    slug: string,
    files: Map<string, RemoteFileInfo>,
    summary: ProjectSyncSummary
  ): Promise<void> {
    const index = await this.readMediaIndex(store, username, slug);
    const local = await this.describeLocalMedia(
      projectKeyOf(username, slug),
      index
    );
    const remoteIds = new Set(
      remoteEntriesOfKind(files, username, slug, 'media').map(p => p.id!)
    );

    const indexChanged = await this.uploadLocalOnlyMedia(
      { store, username, slug, files, summary },
      local,
      remoteIds,
      index
    );

    const localIds = new Set(local.map(m => m.mediaId));
    const downloaded = await this.downloadRemoteOnlyMedia(
      store,
      username,
      slug,
      [...remoteIds].filter(id => !localIds.has(id)),
      index,
      summary
    );
    if (downloaded > 0) {
      this.mediaSync.mediaSyncVersion.update(v => v + 1);
    }

    if (indexChanged) {
      const info = await store.put(
        mediaIndexPath(username, slug),
        JSON.stringify(index)
      );
      files.set(info.path, info);
    }
  }

  /**
   * The project's media on this device. A file can arrive before the index that
   * describes it: it gets its type and name now, if they are known by now.
   */
  private async describeLocalMedia(
    projectKey: string,
    index: RemoteMediaIndex
  ): Promise<MediaInfo[]> {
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
      await this.media.saveMedia(
        projectKey,
        item.mediaId,
        new Blob([blob], { type: mimeType }),
        filename,
        item.generation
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
    const { store, username, slug, files, summary } = ctx;
    const projectKey = projectKeyOf(username, slug);
    let indexChanged = false;
    // Sequential: uploads to the remote store are rate limited and the index
    // is updated as we go.
    await forEachSequential(local, async item => {
      const alreadyRemote = remoteIds.has(item.mediaId);
      if (!alreadyRemote) {
        const blob = await this.media.getMedia(projectKey, item.mediaId);
        if (!blob) return;
        const info = await store.put(
          mediaPath(username, slug, item.mediaId),
          new Uint8Array(await blob.arrayBuffer())
        );
        files.set(info.path, info);
        summary.pushed++;
      }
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

  /** Download media only the remote has. Returns how many were stored. */
  private async downloadRemoteOnlyMedia(
    store: RemoteStore,
    username: string,
    slug: string,
    mediaIds: string[],
    index: RemoteMediaIndex,
    summary: ProjectSyncSummary
  ): Promise<number> {
    const projectKey = projectKeyOf(username, slug);
    let downloaded = 0;
    // Sequential: downloads from the remote store are rate limited, and the
    // first unexpected error stops the rest.
    await forEachSequential(mediaIds, async mediaId => {
      try {
        const file = await store.get(mediaPath(username, slug, mediaId));
        await this.saveRemoteMedia(
          projectKey,
          mediaId,
          file,
          index.items[mediaId]
        );
        downloaded++;
        summary.pulled++;
      } catch (error) {
        if (!(error instanceof RemoteFileNotFoundError)) throw error;
      }
    });
    return downloaded;
  }

  /** Files are uploaded before the index, so it can still lack this one */
  private async saveRemoteMedia(
    projectKey: string,
    mediaId: string,
    file: RemoteFile,
    entry: RemoteMediaDetails | undefined
  ): Promise<void> {
    const blob = new Blob([file.content as BlobPart]);
    const type = await resolveMediaType(
      {
        mimeType: entry?.mimeType ?? '',
        archivePath: file.path,
        filename: entry?.filename,
      },
      blob
    );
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
  private async syncSnapshots(
    store: RemoteStore,
    username: string,
    slug: string,
    files: Map<string, RemoteFileInfo>,
    summary: ProjectSyncSummary
  ): Promise<void> {
    const projectKey = projectKeyOf(username, slug);
    const local = await this.snapshots.getSnapshotsForExport(projectKey);
    const localBySnapshotId = new Map(
      local.map(snap => [snapshotIdOf(snap.id), snap] as const)
    );
    const remotePaths = new Map(
      remoteEntriesOfKind(files, username, slug, 'snapshot').map(
        p => [p.snapshotId!, p.path] as const
      )
    );

    // Sequential: remote uploads are rate limited, and pushes finish before
    // pulls start.
    await forEachSequential(localBySnapshotId, async ([snapshotId, snap]) => {
      if (remotePaths.has(snapshotId)) return;
      const info = await store.put(
        snapshotPath(
          username,
          slug,
          snapshotElementId(snap.documentId),
          snapshotId
        ),
        JSON.stringify(toRemoteSnapshot(snapshotId, snap))
      );
      files.set(info.path, info);
      summary.pushed++;
    });

    await forEachSequential(remotePaths, async ([snapshotId, path]) => {
      if (localBySnapshotId.has(snapshotId)) return;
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
      summary.pulled++;
    });
  }

  /** Download and validate one snapshot file; null when missing or unreadable */
  private async readRemoteSnapshot(
    store: RemoteStore,
    path: string
  ): Promise<RemoteSnapshotJson | null> {
    let file: RemoteFile;
    try {
      file = await store.get(path);
    } catch (error) {
      if (error instanceof RemoteFileNotFoundError) return null;
      throw error;
    }
    const parsed = JSON.parse(
      new TextDecoder().decode(file.content)
    ) as Partial<RemoteSnapshotJson>;
    if (
      parsed.version !== 1 ||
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
    let file: RemoteFile;
    try {
      file = await store.get(mediaIndexPath(username, slug));
    } catch (error) {
      if (!(error instanceof RemoteFileNotFoundError)) throw error;
      return { version: 1, items: {} };
    }
    try {
      const parsed = JSON.parse(
        new TextDecoder().decode(file.content)
      ) as Partial<RemoteMediaIndex>;
      if (
        parsed.version === 1 &&
        parsed.items &&
        typeof parsed.items === 'object'
      ) {
        return { version: 1, items: parsed.items };
      }
    } catch (error) {
      this.logger.warn(
        'CloudSync',
        `Unreadable media index for ${username}/${slug}; rebuilding`,
        error
      );
    }
    return { version: 1, items: {} };
  }

  /**
   * The bookshelf shows the cover that the project's record names. The shared
   * elements doc says which one that is.
   *
   * @param shownCover - What the record named when the elements doc was read. A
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

  private async syncProjectJson(
    store: RemoteStore,
    username: string,
    slug: string,
    files: Map<string, RemoteFileInfo>,
    summary: ProjectSyncSummary
  ): Promise<Project | null> {
    const path = projectJsonPath(username, slug);
    const local = this.localProjects.getProject(username, slug);
    const remoteInfo = files.get(path);
    const record = await this.state.get(path);

    let remote: RemoteProjectJson | null = null;
    if (remoteInfo && remoteInfo.version !== record?.remoteVersion) {
      try {
        const file = await store.get(path);
        remote = JSON.parse(
          new TextDecoder().decode(file.content)
        ) as RemoteProjectJson;
      } catch (error) {
        if (!(error instanceof RemoteFileNotFoundError)) throw error;
      }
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
      return this.localProjects.getProject(username, slug);
    }

    if (!own) return null;

    const digest = projectDigest(own);
    // Changed here, or replaced in the cloud by an older version
    const isOutdated =
      (remote ? projectDigest(remote) : record?.localDigest) !== digest;
    if (!remoteInfo || isOutdated) {
      const info = await store.put(path, JSON.stringify(own, null, 2));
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
    return local;
  }
}
