import { inject, Injectable } from '@angular/core';
import { chunk, forEachSequential } from '@inkweld/async';
import { LoggerService } from '@services/core/logger.service';
import { DocumentService } from '@services/project/document.service';
import {
  type DocumentRevisionEntry,
  type DocumentSyncManifest,
  DocumentSyncManifestService,
  serverDocumentId,
} from '@services/sync/document-sync-manifest.service';
import {
  type DocumentSyncRecord,
  DocumentSyncStateService,
} from '@services/sync/document-sync-state.service';
import { yjsStateDigest } from '@utils/yjs-state-digest';
import * as Y from 'yjs';

/**
 * Concurrent local IndexedDB digest reads while planning. Matches the bulk
 * sync path's default concurrency so the plan and the sync apply similar
 * pressure to the browser's storage layer.
 */
const DOCUMENT_DIGEST_CONCURRENCY = 3;

/** Digest of a document in which nothing was ever written. */
const EMPTY_DIGEST = yjsStateDigest(new Y.Doc());

/** Whether this is a project's tree, with its canvases and timelines. */
function isTree(documentId: string): boolean {
  return documentId.endsWith(':elements');
}

/** The project the server has at an address, and what it listed of it. */
export interface ServerProject {
  /** The project's id on the server, which another one there doesn't have */
  projectId: string;
  manifest: DocumentSyncManifest;
}

/** Result of planning which documents a bulk sync actually needs to open. */
export interface DocumentSyncPlan {
  /** Documents that need a WebSocket sync (new, changed on the server, or edited locally). */
  toSync: string[];
  /** Documents proven unchanged since this device last synced them. */
  skipped: string[];
  /**
   * The pre-sync manifest, used to detect concurrent server edits across the
   * sync run; `null` when the manifest was unavailable and nothing may be
   * checkpointed.
   */
  before: Map<string, DocumentRevisionEntry> | null;
  /** When the plan was made. What is written here later may not be sent. */
  plannedAt: string;
}

/**
 * Decides which documents a bulk sync can skip.
 *
 * A document is skipped only when all three hold:
 *  1. the manifest is available and reports a known, non-null revision for it,
 *  2. this device has a stored sync record for it, and
 *  3. the server revision is unchanged and the local Yjs state-vector digest
 *     still matches the checkpoint — i.e. no local edits since the last sync.
 *
 * Anything else (no record, unknown revision, changed revision, changed local
 * digest, unreadable local state) syncs, so the fast path can only ever *skip
 * work that is provably redundant*, never miss an edit.
 */
@Injectable({
  providedIn: 'root',
})
export class DocumentSyncPlannerService {
  private readonly manifestService = inject(DocumentSyncManifestService);
  private readonly syncState = inject(DocumentSyncStateService);
  private readonly documentService = inject(DocumentService);
  private readonly logger = inject(LoggerService);

  /** Plan a bulk sync for a project. */
  async plan(
    username: string,
    slug: string,
    documentIds: string[]
  ): Promise<DocumentSyncPlan> {
    const plannedAt = new Date().toISOString();
    const manifest = await this.manifestService.getManifest(username, slug);
    if (!manifest) {
      // No manifest: sync everything. Checkpointing is disabled (before=null)
      // because we cannot prove a revision was stable across the run.
      this.logger.debug(
        'DocumentSyncPlanner',
        `Manifest unavailable for ${username}/${slug}; syncing all ${documentIds.length} documents`
      );
      return {
        toSync: [...documentIds],
        skipped: [],
        before: null,
        plannedAt,
      };
    }

    const before = new Map(
      manifest.documents.map(entry => [entry.documentId, entry])
    );
    const records = await this.readRecords(documentIds);

    // Only candidates need a local IndexedDB digest read, and those reads are
    // independent — run them with bounded concurrency so the plan itself does
    // not become the bottleneck on a large project.
    const digests = await this.computeDigests(documentIds, before, records);

    const toSync: string[] = [];
    const skipped: string[] = [];
    for (const documentId of documentIds) {
      if (!digests.get(documentId)) {
        toSync.push(documentId);
      } else {
        skipped.push(documentId);
      }
    }

    this.logger.info(
      'DocumentSyncPlanner',
      `[${username}/${slug}] ${toSync.length} to sync, ${skipped.length} skipped (unchanged)`
    );
    return { toSync, skipped, before, plannedAt };
  }

  /**
   * Read the local state-vector digest for each candidate that *could* be
   * skipped, returning a map of documentId → digest. A document missing from
   * the map cannot be skipped. Reads run with bounded concurrency (IndexedDB
   * opens are cheap but not free).
   */
  private async computeDigests(
    candidates: string[],
    before: Map<string, DocumentRevisionEntry>,
    records: Map<string, DocumentSyncRecord>
  ): Promise<Map<string, string>> {
    const candidatesForRead = candidates.filter(id =>
      this.isSkipCandidate(before.get(id), records.get(id))
    );

    const digests = new Map<string, string>();
    const concurrency = DOCUMENT_DIGEST_CONCURRENCY;
    // Sequential batches: each batch reads concurrently, the next starts after.
    await forEachSequential(
      chunk(candidatesForRead, concurrency),
      async batch => {
        const results = await Promise.all(
          batch.map(async documentId => ({
            documentId,
            digest: await this.documentService.getLocalStateDigest(documentId),
          }))
        );
        for (const { documentId, digest } of results) {
          const record = records.get(documentId);
          if (digest !== null && record && digest === record.stateDigest) {
            digests.set(documentId, digest);
          }
        }
      }
    );
    return digests;
  }

  /**
   * Load stored checkpoints. An unreadable store yields no records, which
   * syncs every document instead of failing the project's sync.
   */
  private async readRecords(
    documentIds: string[]
  ): Promise<Map<string, DocumentSyncRecord>> {
    try {
      return await this.syncState.getMany(documentIds);
    } catch (error) {
      this.logger.warn(
        'DocumentSyncPlanner',
        'Could not read sync checkpoints; syncing all documents',
        error
      );
      return new Map();
    }
  }

  /** Whether the manifest+record permit even considering a skip. */
  private isSkipCandidate(
    entry: DocumentRevisionEntry | undefined,
    record: DocumentSyncRecord | undefined
  ): boolean {
    if (!entry || entry.unknown || entry.revision === null) return false;
    if (!record) return false;
    return record.serverRevision === entry.revision;
  }

  /**
   * Which of these stored documents hold something the server isn't known to
   * hold. A document counts as held only when the server was asked before and
   * nothing was written here since.
   *
   * `server` is what the server answered now, if it could be asked. What an
   * earlier project at the same address held says nothing about this one. Nor
   * does what the server has lost since, or an older backup of it.
   *
   * The tree comes first, then what was edited here since the server was asked.
   */
  async findUnconfirmed(
    documentIds: string[],
    server?: ServerProject
  ): Promise<string[]> {
    const records = await this.readRecords(documentIds);
    const compare = server && this.comparison(server.manifest, records);
    const unconfirmed: string[] = [];
    // Sequential batches: each batch reads concurrently, the next starts after.
    await forEachSequential(
      chunk(documentIds, DOCUMENT_DIGEST_CONCURRENCY),
      async batch => {
        const digests = await Promise.all(
          batch.map(id => this.documentService.getLocalStateDigest(id))
        );
        batch.forEach((documentId, index) => {
          const digest = digests[index];
          if (digest === EMPTY_DIGEST) return;
          const record = records.get(documentId);
          const held =
            record?.projectId !== undefined &&
            record.projectId === (server?.projectId ?? record.projectId) &&
            record.stateDigest === digest &&
            (!compare || compare(documentId) === 'same');
          if (!held) unconfirmed.push(documentId);
        });
      }
    );
    // In case the connection breaks: what was edited here comes first.
    const isUrgent = (id: string) =>
      isTree(id) || records.get(id)?.editedAt !== undefined;
    return [
      ...unconfirmed.filter(isUrgent),
      ...unconfirmed.filter(id => !isUrgent(id)),
    ];
  }

  /**
   * Which of these documents may hold something that the server doesn't. They
   * were edited here and it wasn't asked since, or it has nothing of them, or
   * not the state it had when it was asked. Changes by others look the same.
   * Opens no document, so some may turn out to be the same on both sides, or
   * not to be here either.
   */
  async findDoubtful(
    documentIds: string[],
    { projectId, manifest }: ServerProject
  ): Promise<string[]> {
    const records = await this.readRecords(documentIds);
    const compare = this.comparison(manifest, records);
    return documentIds.filter(id => {
      const record = records.get(id);
      if (record?.editedAt !== undefined) return true;
      const heldBy = record?.projectId;
      // Left from an earlier project at this address.
      if (heldBy !== undefined && heldBy !== projectId) return false;
      const state = compare(id);
      return state === 'none' || (state === 'other' && heldBy !== undefined);
    });
  }

  /**
   * Compares what the server has of a document now with what it had when this
   * device last asked: the same, another state, or none of it.
   */
  private comparison(
    { documents }: DocumentSyncManifest,
    records: ReadonlyMap<string, DocumentSyncRecord>
  ): (documentId: string) => 'same' | 'other' | 'none' | 'unknown' {
    const entries = new Map(documents.map(entry => [entry.documentId, entry]));
    // Older servers list neither the tree nor entries nor what is in the
    // Trash. Of those it's only known that they were there.
    const listsAll = documents.some(entry => isTree(entry.documentId));
    return documentId => {
      const entry = entries.get(serverDocumentId(documentId));
      if (!entry) return listsAll ? 'none' : 'same';
      if (entry.unknown) return 'unknown';
      if (entry.revision === null) return 'none';
      const record = records.get(documentId);
      const last = record?.heldRevision ?? record?.serverRevision;
      return last === entry.revision ? 'same' : 'other';
    };
  }

  /**
   * Those that were edited here since a server last confirmed them. Rejects
   * when that can't be read: none would look like nothing was written.
   */
  async findEdited(documentIds: string[]): Promise<string[]> {
    const records = await this.syncState.getMany(documentIds);
    return documentIds.filter(id => records.get(id)?.editedAt !== undefined);
  }

  /** Whether this server project ever held the document as it was here. */
  async wasHeldBy(projectId: string, documentId: string): Promise<boolean> {
    const records = await this.readRecords([documentId]);
    return records.get(documentId)?.projectId === projectId;
  }

  /**
   * Remember that the server project holds these documents as they are here.
   * Its manifest has to be read after they arrived. Someone else may have
   * changed them in between, so the next bulk sync still opens them.
   * `syncedAt` is when their sending began.
   */
  async confirm(
    { projectId, manifest }: ServerProject,
    digests: ReadonlyMap<string, string>,
    syncedAt: string
  ): Promise<void> {
    const revisions = new Map(
      manifest.documents.map(entry => [entry.documentId, entry.revision])
    );
    await this.store(
      Array.from(digests, ([documentId, stateDigest]) => ({
        documentId,
        serverRevision: null,
        stateDigest,
        syncedAt,
        projectId,
        heldRevision: revisions.get(serverDocumentId(documentId)),
      }))
    );
  }

  /**
   * Persist sync checkpoints after a batch sync.
   *
   * `digests` maps each successfully synced document to its post-merge local
   * state-vector digest. A record is only written when the server revision is
   * **identical before and after** the sync run — that proves no third party
   * edited the document while we were syncing, so the digest is a safe
   * checkpoint. Documents whose revision moved are left uncheckpointed and will
   * sync again next time (conservative, never stale). Nor is anything noted
   * that the server could not store: it loses that at the next restart.
   *
   * A `before` of `null` (manifest was unavailable) disables checkpointing
   * entirely. Never rejects: the documents are already synced, so a failed
   * checkpoint write only costs a redundant sync next time.
   */
  async record(
    username: string,
    slug: string,
    { before, plannedAt }: Pick<DocumentSyncPlan, 'before' | 'plannedAt'>,
    digests: ReadonlyMap<string, string>,
    projectId?: string
  ): Promise<void> {
    if (!before || digests.size === 0) return;

    const afterManifest = await this.manifestService.getManifest(
      username,
      slug
    );
    if (!afterManifest) return;
    const after = new Map(
      afterManifest.documents.map(entry => [entry.documentId, entry])
    );

    const unsaved = new Set(afterManifest.unsaved);

    const records: DocumentSyncRecord[] = [];
    for (const [documentId, digest] of digests) {
      const beforeEntry = before.get(documentId);
      const afterEntry = after.get(documentId);
      if (
        !beforeEntry ||
        !afterEntry ||
        beforeEntry.unknown ||
        afterEntry.unknown ||
        beforeEntry.revision === null ||
        beforeEntry.revision !== afterEntry.revision ||
        unsaved.has(documentId)
      ) {
        continue;
      }
      records.push({
        documentId,
        serverRevision: afterEntry.revision,
        stateDigest: digest,
        syncedAt: plannedAt,
        projectId,
      });
    }
    await this.store(records);
  }

  private async store(records: DocumentSyncRecord[]): Promise<void> {
    if (records.length === 0) return;
    try {
      await this.syncState.setMany(records);
    } catch (error) {
      this.logger.warn(
        'DocumentSyncPlanner',
        'Could not persist sync checkpoints',
        error
      );
    }
  }
}
