/**
 * Pure, runtime-agnostic storage helpers for the Yjs Durable Object.
 *
 * The Cloudflare `DurableObject` base class and `cloudflare:workers` module
 * can't be imported in the Bun test runtime, so the DO class itself isn't
 * unit-testable. These helpers take a minimal `DurableObjectStorage`-shaped
 * object as a dependency, keeping the persistence/replay logic testable while
 * the DO stays a thin wrapper.
 */

import { isSyncFrame, isSyncUpdateFrame } from '../utils/yjs-document-utils';
import { stripTrailingSlashes } from '../utils/string-utils';
import { forEachSequential } from '@inkweld/async';
import { type DoStorage, pagePrefix, type StoredBytes, toBytes } from './do-storage';
import {
  forEachSnapshot,
  hasSnapshot,
  isSnapshotRow,
  type StoredSnapshot,
  writeSnapshot,
} from './yjs-do-snapshot';

/** Cloudflare Durable Object storage caps bulk delete() at 128 keys per call. */
const STORAGE_DELETE_BATCH_LIMIT = 128;

/**
 * Storage key for the revision marker written with each snapshot. Read by
 * {@link YjsDocStorage.readRevision} once no `update:*` rows remain; see there
 * for why the snapshot key cannot double as the token.
 */
function revisionKey(storagePrefix: string): string {
  return `${storagePrefix}revision`;
}

/**
 * Callbacks for replaying persisted state onto a live doc.
 *
 * The two stored formats are NOT interchangeable:
 *  - Incremental `update:*` rows are Yjs *wire-protocol* frames as captured
 *    from the `WSSharedDoc` notify stream — they start with a varuint message
 *    type header (`0` = sync) followed by a sync message.
 *  - The snapshot is a *raw* `Y.encodeStateAsUpdate` payload with no
 *    wire header. It must be applied with `Y.applyUpdate`; feeding it to the
 *    wire-frame handler makes the decoder read the update's leading
 *    client-struct count as a message type, which either throws
 *    ("Unexpected end of array") or silently drops the whole snapshot.
 */
export interface ReplayAppliers {
  /** Apply one incremental wire-protocol frame (e.g. `WSSharedDoc.update`). */
  applyFrame: (frame: Uint8Array) => void;
  /** Apply the raw compacted snapshot (e.g. `Y.applyUpdate(doc, bytes)`). */
  applySnapshot: (bytes: Uint8Array) => void;
}

/** Result metadata from a `loadAndReplay` call. */
export interface LoadResult {
  totalRowsRead: number;
  hadSnapshot: boolean;
  incrementalKeys: string[];
  /**
   * What the rows of `incrementalKeys` take up in storage, and in memory when
   * they are read. It can be more than what they say: up to 1.0.0-beta.13 each
   * row of a renamed project was stored with the whole page it was copied in.
   */
  incrementalBytes: number;
  /** Keys whose frames threw when applied (corrupted / truncated). Purged after load. */
  corruptedKeys: string[];
}

/** Result metadata from a `compact` call. */
export interface CompactResult {
  snapshotWritten: boolean;
  /**
   * Update rows that are still stored although the snapshot holds what they
   * say, for the next compaction to delete: all of them when it was skipped.
   */
  rowsLeft: string[];
  /**
   * Set when compaction was deliberately aborted (the regression guard refused
   * to collapse a populated stored tree into a blank state).
   */
  skippedReason?: string;
}

/**
 * Predicate that can veto a compaction. Receives the bytes of a snapshot
 * currently in storage (or `undefined` when none) and the encoded state about
 * to be written. Returning `true` aborts the compaction: nothing is written and
 * no incremental rows are deleted, so the existing stored state is retained
 * intact. So is a stored snapshot that can't be read, without asking.
 *
 * Used by the Durable Object to block the regression where a doc that failed to
 * load its history (blank state vector) would otherwise overwrite a good
 * snapshot and destroy the incrementals.
 */
export type CompactionGuard = (
  existingSnapshot: Uint8Array | undefined,
  nextState: Uint8Array
) => boolean;

/** Options for {@link YjsDocStorage.compact}. */
export interface CompactOptions {
  /**
   * The stored snapshot is read for it, and can be many megabytes: pass it only
   * when the answer matters.
   */
  skipCompaction?: CompactionGuard;
}

/** Decoded content metrics for a stored snapshot (diagnostic only). */
export interface SnapshotContent {
  elementCount: number | null;
  topLevel: Record<string, number>;
}

/** Injected decoder so this module stays Yjs-free (and Bun-testable). */
export type SnapshotDecoder = (bytes: Uint8Array) => SnapshotContent;

/** One storage row as surfaced by the diagnostic (value bytes discarded). */
export interface StorageKeyInfo {
  key: string;
  bytes: number;
}

/** Per-prefix slice of a {@link StorageDescription}. */
export interface StoragePrefixSummary {
  snapshot: (SnapshotContent & { key: string; bytes: number; decodeError?: string }) | null;
  updateRows: number;
  updateBytes: number;
}

/** Read-only view of a document's Durable Object storage (diagnostic only). */
export interface StorageDescription {
  rawDocumentId: string;
  prefixesScanned: string[];
  canonical: StoragePrefixSummary;
  /** The trailing-slash ghost prefix (`doc:<id>/:`), scanned to detect legacy data. */
  ghost: StoragePrefixSummary;
  keys: StorageKeyInfo[];
  keysTruncated: boolean;
}

/** Prefix + timestamp + zero-padded sequence keeps keys unique AND ordered. */
export function persistUpdateKey(
  storagePrefix: string,
  timestamp: number,
  sequence: number
): string {
  return `${storagePrefix}update:${timestamp}:${String(sequence).padStart(8, '0')}`;
}

/** `bytes` random bytes as lowercase hex. */
function randomHex(bytes: number): string {
  const rand = new Uint8Array(bytes);
  crypto.getRandomValues(rand);
  return Array.from(rand, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The SQLite database size of a SQLite-backed Durable Object, or `undefined`
 * when the storage has no `sql` API (key-value backend, test doubles) or
 * reading it throws.
 */
export function readSqlDatabaseSize(storage: DoStorage): number | undefined {
  try {
    const size = storage.sql?.databaseSize;
    return typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Split a storage listing into sync frames to replay vs. non-sync (awareness
 * / presence) frames to purge. Awareness frames were persisted by an older
 * version of the DO and must never be replayed — they're ephemeral and
 * replaying them grows the load cost without bound.
 */
export function partitionPersistedFrames(entries: Map<string, StoredBytes>): {
  syncFrames: Uint8Array[];
  staleKeys: string[];
} {
  const syncFrames: Uint8Array[] = [];
  const staleKeys: string[] = [];
  for (const [key, updateArray] of entries.entries()) {
    const frame = toBytes(updateArray);
    if (isSyncFrame(frame)) {
      syncFrames.push(frame);
    } else {
      staleKeys.push(key);
    }
  }
  return { syncFrames, staleKeys };
}

/** Split `keys` into batches of at most the Durable Object delete() limit. */
export function chunkKeysForDelete(
  keys: string[],
  batchSize = STORAGE_DELETE_BATCH_LIMIT
): string[][] {
  if (keys.length === 0) return [];
  // Guard against a non-positive batch size, which would infinite-loop.
  const safe = batchSize > 0 ? batchSize : STORAGE_DELETE_BATCH_LIMIT;
  const batches: string[][] = [];
  for (let i = 0; i < keys.length; i += safe) {
    batches.push(keys.slice(i, i + safe));
  }
  return batches;
}

/** Decode a stored snapshot to see whether it is full or empty. */
function describeSnapshot(
  { key, bytes }: StoredSnapshot,
  decode: SnapshotDecoder
): StoragePrefixSummary['snapshot'] {
  const empty = { key, bytes: bytes?.byteLength ?? 0, elementCount: null, topLevel: {} };
  if (!bytes) return { ...empty, decodeError: 'A part of it is missing' };
  try {
    return { ...empty, ...decode(bytes) };
  } catch (err) {
    return { ...empty, decodeError: String(err) };
  }
}

/**
 * Read-only diagnostic: page a document's storage under BOTH the canonical
 * prefix (`doc:<id>:`) and the trailing-slash ghost prefix (`doc:<id>/:`),
 * reporting per-key byte lengths (values discarded page-by-page to bound
 * memory) and decoding any snapshot via the injected `decode` so callers can
 * see whether the stored state is full or empty — without writing anything or
 * touching a live document.
 *
 * `rawDocumentId` is the *un-stripped* id as the client sent it; the canonical
 * prefix is derived by stripping trailing slashes, and the ghost prefix adds
 * one back, so a single call reveals data that lives under either convention.
 *
 * Pure (no Yjs import): the snapshot decoder is injected so this is testable
 * with a mock storage + mock decoder under Bun.
 */
export async function describeDocStorage(
  storage: DoStorage,
  rawDocumentId: string,
  decode: SnapshotDecoder,
  options?: { maxKeys?: number }
): Promise<StorageDescription> {
  const maxKeys = options?.maxKeys ?? 5000;
  const stripped = stripTrailingSlashes(rawDocumentId);
  const canonicalPrefix = `doc:${stripped}:`;
  const ghostPrefix = `doc:${stripped}/:`;

  const keys: StorageKeyInfo[] = [];
  let keysTruncated = false;

  const scan = async (prefix: string): Promise<StoragePrefixSummary> => {
    let updateRows = 0;
    let updateBytes = 0;
    const revKeyForPrefix = revisionKey(prefix);

    await pagePrefix(storage, prefix, (page) => {
      for (const [key, value] of page.entries()) {
        const { byteLength } = toBytes(value);
        if (keys.length < maxKeys) {
          keys.push({ key, bytes: byteLength });
        } else {
          keysTruncated = true;
        }

        if (key !== revKeyForPrefix && !isSnapshotRow(prefix, key)) {
          updateRows++;
          updateBytes += byteLength;
        }
      }
    });

    const snapshots: StoragePrefixSummary['snapshot'][] = [];
    await forEachSnapshot(storage, prefix, (stored) => {
      snapshots.push(describeSnapshot(stored, decode));
    });
    return { snapshot: snapshots.at(-1) ?? null, updateRows, updateBytes };
  };

  const canonical = await scan(canonicalPrefix);
  const ghost = await scan(ghostPrefix);

  return {
    rawDocumentId,
    prefixesScanned: [canonicalPrefix, ghostPrefix],
    canonical,
    ghost,
    keys,
    keysTruncated,
  };
}

/**
 * Logger subset the storage helpers call. Matches the child-logger shape from
 * `logger.service.ts` so the DO can pass its `projDOLog` straight through.
 */
export interface StorageLogger {
  debug(message: string, data?: Record<string, unknown>): void;
  warn(message: string, data?: Record<string, unknown>): void;
  error(message: string, error?: unknown, data?: Record<string, unknown>): void;
}

/**
 * Yjs document persistence + replay, decoupled from the Durable Object base
 * class so it can be unit-tested with a mock `DoStorage`.
 *
 * Storage strategy — snapshot + paged incremental updates:
 *  - `loadAndReplay` reads the compacted snapshot (one row, or some when the
 *    document is large: see yjs-do-snapshot.ts), then pages the incremental
 *    update keys written since the last compaction (`limit` + `startAfter`) so
 *    peak memory stays bounded regardless of how long the history is. Legacy
 *    non-sync (awareness/presence) rows are purged afterwards.
 *  - `persist` drops awareness/presence frames (ephemeral) and writes sync
 *    frames as compact `Uint8Array` BLOBs under a collision-free key.
 *  - `compact` merges all incremental update rows into a single snapshot,
 *    so that the next load doesn't read them. Safe for offline clients:
 *    `Y.encodeStateAsUpdate` preserves the full state vector (all clientIDs +
 *    clocks), so the Yjs sync protocol can still compute correct diffs against
 *    a compacted state. CRDT merge is commutative and idempotent.
 */
export class YjsDocStorage {
  private sequence = 0;
  /**
   * Documents with an update that could not be stored, and the number of the
   * latest one. The next load misses it, unless a snapshot is written first.
   */
  private readonly failedWrites = new Map<string, number>();

  constructor(
    private readonly storage: DoStorage,
    private readonly log: StorageLogger
  ) {}

  /**
   * Replay persisted state onto `sharedDoc`: snapshot first, then paged
   * incremental updates. Purges legacy non-sync rows.
   * Throws on storage read/replay failure so the caller can drop a cached
   * blank doc and retry.
   *
   * The snapshot and the incremental rows are stored in different formats and
   * MUST go through different appliers — see {@link ReplayAppliers}. Routing
   * both through the wire-frame handler was the root cause of every snapshot
   * "corruption" on load: the raw snapshot bytes never parse as a wire frame,
   * so a compacted document reloaded as blank.
   */
  async loadAndReplay(documentId: string, appliers: ReplayAppliers): Promise<LoadResult> {
    const { applyFrame, applySnapshot } = appliers;
    const storagePrefix = `doc:${documentId}:`;
    const updatePrefix = `${storagePrefix}update:`;

    let totalRowsRead = 0;
    let hadSnapshot = false;
    const corruptedKeys: string[] = [];

    await forEachSnapshot(this.storage, storagePrefix, (snapshot) => {
      totalRowsRead += snapshot.rows;
      if (this.replaySnapshot(documentId, snapshot, applySnapshot)) {
        hadSnapshot = true;
      } else {
        corruptedKeys.push(snapshot.key);
      }
    });

    const incrementalKeys: string[] = [];
    let incrementalBytes = 0;
    let incrementalSyncFrames = 0;
    const purgeKeys: string[] = [];

    const rowsRead = await pagePrefix(this.storage, updatePrefix, (page) => {
      const { syncFrames, staleKeys } = partitionPersistedFrames(page);
      const staleKeySet = new Set(staleKeys);

      // Build the ordered list of sync-frame keys (page keys minus stale keys,
      // in the same order partitionPersistedFrames pushed syncFrames).
      const syncKeys: string[] = [];
      for (const key of page.keys()) {
        if (!staleKeySet.has(key)) syncKeys.push(key);
      }

      const pageCorrupted: string[] = [];
      for (let i = 0; i < syncFrames.length; i++) {
        try {
          applyFrame(syncFrames[i]);
          incrementalSyncFrames++;
          incrementalBytes += syncFrames[i].buffer.byteLength;
        } catch (err) {
          const key = syncKeys[i] ?? `unknown-${i}`;
          this.log.error(`Corrupted frame at ${key} for ${documentId} — skipping`, err);
          pageCorrupted.push(key);
        }
      }
      corruptedKeys.push(...pageCorrupted);

      const corruptedSet = new Set(pageCorrupted);
      for (const key of syncKeys) {
        if (!corruptedSet.has(key)) incrementalKeys.push(key);
      }

      purgeKeys.push(...staleKeys, ...pageCorrupted);
    });
    totalRowsRead += rowsRead;
    // Sequential: bounded DO storage delete batches, one at a time.
    await forEachSequential(chunkKeysForDelete(purgeKeys), (batch) =>
      this.deleteBatch(batch, documentId, purgeKeys.length)
    );

    if (rowsRead === 0 && !hadSnapshot) {
      this.log.debug(`No persisted updates found for ${documentId} - starting fresh`);
      return {
        totalRowsRead: 0,
        hadSnapshot: false,
        incrementalKeys: [],
        incrementalBytes: 0,
        corruptedKeys: [],
      };
    }

    if (corruptedKeys.length > 0) {
      // Note: a corrupted *snapshot* is intentionally NOT deleted — it is kept
      // as the last-good copy so a future decode fix (or a manual recovery) can
      // still read it. Only corrupted *incremental* frames (and stale awareness
      // rows) are purged, above. The wording here reflects that to avoid
      // implying the snapshot was destroyed.
      this.log.warn(
        `Skipped ${corruptedKeys.length} corrupted frame(s) on load for ${documentId} (corrupted incrementals purged; any corrupted snapshot retained as last-good copy)`,
        {
          keys: corruptedKeys,
        }
      );
    }

    this.log.debug(
      `Loaded document ${documentId} from storage: snapshot=${hadSnapshot}, ${incrementalSyncFrames} incremental sync frames (paged), ${incrementalKeys.length} live update rows, ${corruptedKeys.length} corrupted purged`
    );

    return { totalRowsRead, hadSnapshot, incrementalKeys, incrementalBytes, corruptedKeys };
  }

  /** Apply a stored snapshot. Returns whether it could be read. */
  private replaySnapshot(
    documentId: string,
    { key, bytes }: StoredSnapshot,
    applySnapshot: ReplayAppliers['applySnapshot']
  ): boolean {
    const skipped = `Corrupted snapshot for ${documentId} — skipping (incrementals may still reconstruct partial state)`;
    if (!bytes) {
      this.log.error(skipped, undefined, { key, reason: 'a part of it is missing' });
      return false;
    }
    try {
      applySnapshot(bytes);
      return true;
    } catch (err) {
      this.log.error(skipped, err);
      return false;
    }
  }

  /**
   * Read the current revision token for a document without loading it.
   *
   * The token is:
   *  - the newest incremental `update:*` key (timestamp + zero-padded sequence
   *    + random suffix, so key order matches write order), or
   *  - once every incremental row has been compacted away, the unique marker
   *    {@link compact} wrote alongside the snapshot.
   *
   * The snapshot key itself is never used as a token: it is a fixed name that
   * every compaction overwrites, so `snapshot → edits → compaction` would
   * return to the same token and a client holding the old one would skip a
   * changed document.
   *
   * One bounded reverse `list` (plus at most three point reads when no update
   * rows remain), so this is O(1) in the document's history. `revision: null`
   * means nothing has been persisted (nothing to pull). A snapshot written
   * before markers existed gets one backfilled on first read — a fresh token
   * no client can already hold, so it cannot match a stale checkpoint.
   * `unknown: true` means that backfill failed, so the caller must sync rather
   * than skip.
   * The token is *not* comparable against the Bun runtime's clock token —
   * clients only ever compare a token to one previously received from the same
   * server.
   */
  async readRevision(documentId: string): Promise<{ revision: string | null; unknown?: true }> {
    const storagePrefix = `doc:${documentId}:`;
    // Scope the scan to `update:` — a whole-prefix scan would also match the
    // rows of any document whose id extends this one (`doc:<id>:<more>:...`).
    const newest = await this.storage.list<StoredBytes>({
      prefix: `${storagePrefix}update:`,
      limit: 1,
      reverse: true,
    });
    const first = newest.keys().next();
    if (!first.done) return { revision: first.value };

    const marker = await this.storage.get<StoredBytes>(revisionKey(storagePrefix));
    if (marker) return { revision: new TextDecoder().decode(toBytes(marker)) };

    if (!(await hasSnapshot(this.storage, storagePrefix))) return { revision: null };
    try {
      return { revision: await this.writeRevisionMarker(storagePrefix) };
    } catch (err) {
      this.log.warn(`Failed to backfill revision marker for ${documentId}`, { error: String(err) });
      return { revision: null, unknown: true };
    }
  }

  /** Write a fresh, never-repeating revision marker and return its token. */
  private async writeRevisionMarker(storagePrefix: string): Promise<string> {
    const token = `snapshot:${Date.now()}:${randomHex(8)}`;
    await this.storage.put(revisionKey(storagePrefix), new TextEncoder().encode(token));
    return token;
  }

  /**
   * Delete one batch of keys, swallowing + logging failures (best-effort
   * purge/compaction cleanup). Returns the keys that are still stored.
   */
  private async deleteBatch(
    batch: string[],
    documentId: string,
    totalForLog: number
  ): Promise<string[]> {
    try {
      await this.storage.delete(batch);
      return [];
    } catch (err) {
      this.log.warn(`Failed to delete ${batch.length} of ${totalForLog} rows for ${documentId}`, {
        error: String(err),
      });
      return batch;
    }
  }

  /**
   * Merge incremental update rows into a single snapshot.
   *
   * Write order is snapshot-first, then delete: if the DO crashes between the
   * two steps the next load applies the snapshot AND the leftover incrementals.
   * Yjs updates are idempotent, so double-applying is correct (just slightly
   * wasteful until the next compaction cleans up).
   *
   * Never run two of these at once for a document: the parts of a large
   * snapshot would mix (DocCompactor sees to it).
   *
   * @param encodedState The full document state from `Y.encodeStateAsUpdate(doc)`.
   * @param rowKeys The update rows that `encodedState` contains, which are
   *   deleted. Rows aren't listed here: that reads them all again, and would
   *   find rows that were written after the state was encoded.
   */
  async compact(
    documentId: string,
    encodedState: Uint8Array,
    rowKeys: string[],
    options?: CompactOptions
  ): Promise<CompactResult> {
    const storagePrefix = `doc:${documentId}:`;
    const failedWrite = this.failedWrites.get(documentId);

    // Regression guard: when supplied, ask whether writing `encodedState` would
    // destroy a populated stored tree (e.g. the in-memory doc is a blank
    // failed-load state while storage still holds content). If so, abort
    // entirely — write nothing, delete nothing — so the existing snapshot and
    // incrementals survive as the recovery path.
    if (
      options?.skipCompaction &&
      (await this.isVetoed(storagePrefix, encodedState, options.skipCompaction))
    ) {
      this.log.warn(
        `Skipping compaction for ${documentId}: regression guard tripped (stored snapshot has content but the next state is a blank/failed-load state); retaining existing snapshot + incremental rows`,
        { documentId, nextBytes: encodedState.byteLength }
      );
      return { snapshotWritten: false, rowsLeft: rowKeys, skippedReason: 'regression-guard' };
    }

    // Store the raw bytes (compact BLOB), not Array.from(bytes) — the latter
    // inflates stored size ~8x (one boxed number per byte) and the in-memory
    // load cost likewise.
    const replaced = await writeSnapshot(this.storage, storagePrefix, encodedState);
    // It holds all of the document, but not what failed to be stored since.
    if (this.failedWrites.get(documentId) === failedWrite) {
      this.failedWrites.delete(documentId);
    }
    // A fresh marker per snapshot write, so the revision token never repeats
    // (see readRevision). Written after the snapshot: a crash in between leaves
    // the update rows in place, and those still supply the token.
    await this.writeRevisionMarker(storagePrefix);

    const stillStored = new Set<string>();
    const superseded = [...replaced, ...rowKeys];
    // Sequential: bounded DO storage delete batches, one at a time.
    await forEachSequential(chunkKeysForDelete(superseded), async (batch) => {
      for (const key of await this.deleteBatch(batch, documentId, superseded.length)) {
        stillStored.add(key);
      }
    });

    const rowsLeft = rowKeys.filter((key) => stillStored.has(key));
    this.log.debug(
      `Compacted document ${documentId}: ${rowKeys.length - rowsLeft.length}/${rowKeys.length} update rows merged into a snapshot of ${encodedState.byteLength} bytes`
    );
    return { snapshotWritten: true, rowsLeft };
  }

  /** Whether `guard` wants the stored snapshot to stay. */
  private async isVetoed(
    storagePrefix: string,
    encodedState: Uint8Array,
    guard: CompactionGuard
  ): Promise<boolean> {
    const answers: boolean[] = [];
    await forEachSnapshot(this.storage, storagePrefix, ({ bytes }) => {
      answers.push(!bytes || guard(bytes, encodedState));
    });
    return answers.length > 0 ? answers.includes(true) : guard(undefined, encodedState);
  }

  /**
   * Read-only diagnostic over this document's storage. Thin wrapper that hands
   * the already-wired `DoStorage` to the pure {@link describeDocStorage} helper
   * so the Durable Object can expose it without re-implementing the paging.
   */
  describeStorage(
    rawDocumentId: string,
    decode: SnapshotDecoder,
    options?: { maxKeys?: number }
  ): Promise<StorageDescription> {
    return describeDocStorage(this.storage, rawDocumentId, decode, options);
  }

  /**
   * Read-only: how many rows a document takes. Counts the update rows by
   * reading them, each a billed row read.
   */
  async countRows(
    documentId: string
  ): Promise<{ hasSnapshot: boolean; snapshotRows: number; incrementalRows: number }> {
    const storagePrefix = `doc:${documentId}:`;
    let snapshotRows = 0;
    await forEachSnapshot(this.storage, storagePrefix, ({ rows }) => {
      snapshotRows += rows;
    });
    const incrementalRows = await pagePrefix(this.storage, `${storagePrefix}update:`, () => {});
    return { hasSnapshot: snapshotRows > 0, snapshotRows, incrementalRows };
  }

  /**
   * Read-only: total bytes held by the Durable Object's storage across every
   * key. A Durable Object is scoped to a single project, so this is the
   * approximate size of all Yjs document data for that project. Pages through
   * all keys with bounded memory (values are discarded page-by-page) so it is
   * safe on documents with very large histories. Used for admin/settings size
   * reporting.
   */
  async getTotalStorageBytes(): Promise<number> {
    // SQLite-backed objects know their own size: one property read instead of
    // reading (and being billed for) every stored row. It counts the whole
    // database file, so it runs a little above the sum of the values, and it
    // is the figure Cloudflare bills storage by.
    const sqlSize = readSqlDatabaseSize(this.storage);
    if (sqlSize !== undefined) return sqlSize;

    let total = 0;
    await pagePrefix(this.storage, '', (page) => {
      for (const value of page.values()) {
        total += toBytes(value).byteLength;
      }
    });
    return total;
  }

  /**
   * Persist a Yjs wire frame. Only sync *update* frames are stored:
   * awareness/presence are ephemeral and persisting them grew the update log
   * without bound, and the sync-step-2 reply sent to each connecting client
   * is the server's existing state (see `isSyncUpdateFrame`).
   * Returns the key written, or null if the frame was filtered out.
   *
   * The frame is stored as a compact `Uint8Array` BLOB (not `Array.from`,
   * which would box every byte as a JS number and inflate storage ~8x).
   *
   * A short random suffix is appended to the key so a Durable Object that
   * restarts (resetting its in-memory `sequence` to 0) makes reuse of a key
   * written before the restart negligibly unlikely. Lexicographic ordering is
   * preserved by timestamp-then-seq; the random suffix only breaks ties that
   * would otherwise have collided.
   *
   * Storage write failures are caught and logged — the caller invokes this
   * fire-and-forget (`void …persist()`), so a rejected `put` would otherwise
   * surface as an unhandled rejection. The update has already been applied to
   * the in-memory doc and broadcast to live peers; a failed durable write
   * means that update is lost on the next hibernation/reload, which is logged
   * for diagnosis rather than silently dropped.
   */
  async persist(documentId: string, frame: Uint8Array): Promise<string | null> {
    if (!isSyncUpdateFrame(frame)) return null;
    const storagePrefix = `doc:${documentId}:`;
    const base = persistUpdateKey(storagePrefix, Date.now(), this.sequence++);
    const key = `${base}:${randomHex(16)}`;
    try {
      await this.storage.put(key, frame);
    } catch (err) {
      this.noteUnsaved(documentId);
      this.log.error(`Failed to persist update for ${documentId}`, err);
    }
    return key;
  }

  /**
   * Note that an update of the document is only in memory, until a snapshot
   * holds all of it.
   */
  noteUnsaved(documentId: string): void {
    this.failedWrites.set(documentId, this.sequence++);
  }

  /** Documents whose latest changes are only in memory. */
  getUnsavedDocuments(): string[] {
    return [...this.failedWrites.keys()];
  }

  /** For when the documents in memory are dropped and loaded again. */
  forgetFailedWrites(): void {
    this.failedWrites.clear();
  }
}
