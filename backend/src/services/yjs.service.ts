import * as Y from 'yjs';
import { WS_CLOSE_ACCESS_CHANGED, WS_CLOSE_FORBIDDEN } from '../utils/ws-close-codes';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { fileStorageService } from './file-storage.service';
import { createHash } from 'node:crypto';
import * as path from 'node:path';
import { type Element, type ElementType } from '../types/element.types';
import { logger } from './logger.service';
import { activityService } from './activity.service';
import type { DatabaseInstance } from '../types/context';
import type { DocumentRevisionEntry } from '../types/document-revision.types';
import { forEachSequential } from '@inkweld/async';
import { readElementRows, type OrderedRow } from '@inkweld/project-library';
import { documentProjectKey, parseDocumentId } from '../utils/yjs-document-id';
import { MAX_YJS_JSON_DEPTH, isYjsMessageWithinLimits } from '../utils/yjs-message-limits';
import { parseTrackableElementId } from '../utils/yjs-document-utils';
import { WordLedger } from '../utils/word-ledger';
import { onSessionsRevoked } from '../utils/session-validity';
import {
  elementActivityBetween,
  readElementsSnapshot,
  type ElementsSnapshot,
} from '../utils/element-activity';

const yjsLog = logger.child('Yjs');

/**
 * Stop the interval y-protocols' `Awareness` starts in its constructor, which
 * renews the document's own awareness state and drops other clients' states
 * after 30 s without an update. The server publishes no awareness state of its
 * own and removes a socket's states when the socket closes (`handleDisconnect`),
 * so the interval has nothing to do. The Durable Object stops it too.
 */
function stopAwarenessInterval(awareness: awarenessProtocol.Awareness): void {
  const { _checkInterval: interval } = awareness as {
    _checkInterval?: ReturnType<typeof setInterval>;
  };
  if (interval !== undefined) clearInterval(interval);
}

/**
 * The subset of `y-leveldb`'s LeveldbPersistence this service uses. Typed
 * structurally because the package's `exports` don't expose its types cleanly.
 */
interface LeveldbPersistence {
  getYDoc(docName: string): Promise<Y.Doc>;
  storeUpdate(docName: string, update: Uint8Array): Promise<unknown>;
  /**
   * Merge all stored incremental updates for a document into a single row and
   * clear the prior range (`y-leveldb`). Keeps on-disk storage proportional to
   * document content instead of full edit history.
   */
  flushDocument(docName: string): Promise<void>;
  /** Names of every document stored in this database. */
  getAllDocNames(): Promise<string[]>;
  /** Remove a document's updates and state vector. */
  clearDocument(docName: string): Promise<void>;
  destroy(): Promise<void>;
  /**
   * Run `f` inside y-leveldb's serialized transaction, handing it the raw
   * LevelDB handle. Used to read a document's newest update without loading
   * the whole document (see {@link YjsService.getDocumentRevisions}).
   */
  _transact<T>(f: (db: unknown) => Promise<T>): Promise<T>;
}

/** A stored update. Its key is `['v1', docName, 'update', clock]`. */
interface StoredUpdate {
  key: [string, string, string, number];
  value: Uint8Array;
}

/**
 * Read a document's stored updates straight from LevelDB. Asked for the newest
 * one only: a reverse scan with `limit: 1`, so it is O(1) and never loads the
 * document's update history.
 */
type GetLevelUpdatesEntries = (
  db: unknown,
  docName: string,
  opts: { reverse: true; limit: 1 }
) => Promise<StoredUpdate[]>;

/**
 * Lazily-loaded pieces of `y-leveldb`. Kept as a pair so the reader travels
 * with the constructor through the same deferred import.
 */
interface LeveldbModule {
  LeveldbPersistence: new (location: string) => LeveldbPersistence;
  getLevelUpdatesEntries: GetLevelUpdatesEntries;
}

/**
 * Lazily import `y-leveldb` on first use. This service only persists via
 * LevelDB on the Bun/Node runtime, but the module is also pulled into the
 * Cloudflare Worker bundle — a top-level import initialised the whole LevelDB
 * dependency chain inside the Worker at startup (and, as a side effect, made
 * lib0's singleton error stacks point at the y-leveldb import chain, which is
 * how it ended up as a red herring in DO "corrupted snapshot" logs). Deferring
 * the import means the Worker never initialises any of it.
 */
let leveldbModulePromise: Promise<LeveldbModule> | null = null;

/** Remove any trailing `/` from a document id (no regex, so no backtracking). */
function stripTrailingSlashes(documentId: string): string {
  let end = documentId.length;
  while (end > 0 && documentId[end - 1] === '/') end--;
  return documentId.slice(0, end);
}

/**
 * The revision token of a stored document: the clock of its newest update and
 * a hash of that update. The clock alone can come back: a store that was lost,
 * or replaced by an older backup, counts on from where it is, and then other
 * text gets the number that a device has noted for its own.
 */
function revisionOf({ key, value }: StoredUpdate): string {
  const hash = createHash('sha256').update(value).digest('base64url').slice(0, 11);
  return `${key[3]}.${hash}`;
}

function loadLeveldbModule(): Promise<LeveldbModule> {
  // @ts-expect-error - y-leveldb has types but package.json exports aren't properly configured
  leveldbModulePromise ??= import('y-leveldb').then((mod: LeveldbModule) => mod);
  return leveldbModulePromise;
}
async function loadLeveldbPersistence(): Promise<new (location: string) => LeveldbPersistence> {
  return (await loadLeveldbModule()).LeveldbPersistence;
}

const messageSync = 0;
const messageAwareness = 1;

/**
 * Incremental update rows stored per document before a LevelDB compaction
 * (`flushDocument`) is triggered. Matches the Durable Object path's
 * `COMPACT_THRESHOLD` so both runtimes bound storage the same way. Local to
 * this file — importing from `durable-objects/` would pull the Worker-side
 * module into the Bun bundle (see `loadLeveldbPersistence`).
 */
export const LEVELDB_COMPACT_THRESHOLD = 50;

/** How long after a failed write a project's store is renewed first (see {@link StoreDamage}). */
export const DEFAULT_RENEWAL_PAUSE_MS = 1000;

/** The longest pause between two tries to renew a store. */
const MAX_RENEWAL_PAUSE_MS = 30_000;

/** What opening a store can write: LevelDB makes a table of its log, which holds up to 4 MB. */
const LEVELDB_LOG_BYTES = 4 * 1024 * 1024;

/** Convert a non-null value to a string without producing '[object Object]'. */
export function coerceToString(value: NonNullable<unknown>): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return JSON.stringify(value) ?? '';
}

/**
 * The slice of a WebSocket the service uses. Bun's ServerWebSocket, the `ws`
 * package's WebSocket and Workers' WebSocket all satisfy it.
 */
export interface YjsSocket {
  send(data: string | Uint8Array): unknown;
  close(code?: number, reason?: string): unknown;
}

export interface WSSharedDoc {
  name: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  /**
   * Map from each connected WebSocket to the set of awareness client IDs it
   * "controls" (i.e. whose state it broadcast on this connection). Kept in
   * sync via the awareness `update` listener so that on disconnect we can
   * remove exactly the stale client IDs for that socket — otherwise remote
   * peers keep seeing the ghost user until the doc is garbage-collected.
   */
  conns: Map<YjsSocket, Set<number>>;
  /** Change listener registered on `doc.awareness` — kept here so cleanup can unregister it. */
  awarenessChangeListener?: (
    changes: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown
  ) => void;
  /**
   * Maps each authenticated WebSocket to the userId that owns it. Populated
   * after a successful auth handshake so the update listener can attribute
   * element-CRUD activity events to the correct user.
   */
  wsUserIds: Map<YjsSocket, string>;
  /**
   * Last-known snapshot of the elements array (only populated for `elements/`
   * documents). Keyed by element id; used to diff creates/renames/deletes.
   */
  elementSnapshot?: ElementsSnapshot;
  /** Credits words to the sockets that bring them. Only for texts that people write. */
  words?: WordLedger;
}

/**
 * A project whose LevelDB store refused a write. A write that breaks off
 * half-way, as on a full disk, leaves a broken record in the store's log, and
 * the next time the store is opened, what was written behind that record is
 * gone, whichever document it belongs to. So the store takes nothing more
 * until it is renewed (`YjsService.renewStore`), however good later writes
 * would look, and the project's documents stay in memory until then.
 */
interface StoreDamage {
  /** Changes stay in memory for now: every document is written whole later. */
  isWaiting: boolean;
  /** Tries to renew the store so far. The pause before the next one grows with them. */
  tries: number;
  /** Starts the next try. */
  timer?: ReturnType<typeof setTimeout>;
  /** The try that is running. */
  renewal?: Promise<void>;
}

/** How long an idle document (no sockets) stays in memory before eviction. */
export const DEFAULT_IDLE_CLEANUP_MS = 60_000;

export class YjsService {
  constructor(
    private readonly idleCleanupMs: number = DEFAULT_IDLE_CLEANUP_MS,
    private readonly renewalPauseMs: number = DEFAULT_RENEWAL_PAUSE_MS
  ) {}

  private readonly docs = new Map<string, WSSharedDoc>();
  /**
   * Pending idle-eviction timers by documentId. Each timer is tied to the doc
   * object it was armed for and is cancelled when the doc is reused, renamed
   * or destroyed, so a stale timer can never evict a live replacement that
   * was created under the same name (see scheduleIdleCleanup).
   */
  private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /**
   * In-flight document loads, keyed by documentId. `getDocument` awaits
   * LevelDB before publishing to `docs`, so two concurrent callers (two tabs,
   * a reconnect storm) used to both miss the cache and build two divergent
   * `Y.Doc`s on the same directory — the loser's socket then edited an orphan
   * that was never broadcast or persisted. The Promise is cached BEFORE the
   * load starts so the second caller joins the first load instead. Mirrors
   * `getOrCreateDocument` in the Durable Object.
   */
  private readonly pendingLoads = new Map<string, Promise<WSSharedDoc>>();
  // Map by project key (username:projectSlug) instead of documentId
  private readonly persistences = new Map<string, LeveldbPersistence>();
  /** The opening of each store this service made. Who asks for a store waits for it. */
  private readonly openings = new WeakMap<LeveldbPersistence, Promise<void>>();
  /**
   * Handles taken out of `persistences` that are still closing, by project
   * key. Each settles once the LevelDB lock is released; a new handle for the
   * same project waits for it (see `getPersistenceForProject`).
   */
  private readonly closingPersistences = new Map<string, Promise<void>>();
  /** Projects (`username:projectSlug`) with a failed write since their store was opened. */
  private readonly damagedStores = new Map<string, StoreDamage>();
  /**
   * Per-document count of incremental updates persisted since the last
   * LevelDB compaction. When a document reaches `LEVELDB_COMPACT_THRESHOLD`
   * a `flushDocument` compaction is fired and the counter resets immediately
   * (optimistic, mirroring the Durable Object path), so exactly one flush is
   * in flight per burst; a failed flush defers compaction to the next batch —
   * incremental rows remain intact and `getYDoc`'s load-time trim (>500 rows)
   * is the backstop.
   */
  private readonly pendingSinceCompact = new Map<string, number>();

  /**
   * The project key (`username:projectSlug`) of a document id, or null for an
   * id that is not `username:projectSlug:docName`. Helpers that walk every
   * key in `docs` skip ids they cannot parse.
   */
  private projectKeyOf(documentId: string): string | null {
    const parsed = parseDocumentId(documentId);
    return parsed ? documentProjectKey(parsed) : null;
  }

  /** The project's documents that are in memory. */
  private documentsOf(projectKey: string): WSSharedDoc[] {
    return Array.from(this.docs.values()).filter(
      (doc) => this.projectKeyOf(doc.name) === projectKey
    );
  }

  /** The loads of the project's documents that are under way. */
  private loadsOf(projectKey: string): Promise<WSSharedDoc>[] {
    return Array.from(this.pendingLoads)
      .filter(([documentId]) => this.projectKeyOf(documentId) === projectKey)
      .map(([, load]) => load);
  }

  /**
   * Get or create a document.
   *
   * Concurrent callers for the same documentId share one load (see
   * `pendingLoads`); a failed load is dropped so a later call can retry.
   */
  async getDocument(documentId: string): Promise<WSSharedDoc> {
    const doc = await this.getOrLoadDocument(documentId);
    // A document with no sockets is a headless open (HTTP / MCP / activity
    // observers). Those callers never disconnect, so nothing else would ever
    // arm the idle timer — such docs (and their project's LevelDB handle) used
    // to stay in memory for the life of the process. Arm / re-arm it here; a
    // socket attaching in the meantime cancels it (handleConnection).
    if (doc.conns.size === 0) {
      this.scheduleIdleCleanup(doc);
    }
    return doc;
  }

  private async getOrLoadDocument(documentId: string): Promise<WSSharedDoc> {
    const existing = this.docs.get(documentId);
    if (existing) return existing;

    const inFlight = this.pendingLoads.get(documentId);
    if (inFlight) return inFlight;

    const load = this.createDocument(documentId).finally(() => {
      this.pendingLoads.delete(documentId);
    });
    this.pendingLoads.set(documentId, load);
    try {
      return await load;
    } catch (error) {
      // No idle document will ever close the store for a load that failed, and
      // the next load does better with one that is opened anew.
      const projectKey = this.projectKeyOf(documentId);
      if (projectKey) await this.closePersistenceIfUnused(projectKey);
      throw error;
    }
  }

  /**
   * (Re)arm the idle-eviction timer for `doc`. The callback re-checks that the
   * map still holds this exact object and that it has no sockets before doing
   * anything: eviction used to be by name, so a timer armed for an old object
   * (e.g. one destroyed by a rename) could evict and destroy the live doc
   * later created under the same name, and close its project's LevelDB
   * handle from under it.
   */
  private scheduleIdleCleanup(doc: WSSharedDoc): void {
    this.cancelIdleCleanup(doc.name);
    const timer = setTimeout(() => {
      this.idleTimers.delete(doc.name);
      // Nothing awaits a timer, so a rejection here would go unhandled.
      void this.evictStoredDocument(doc).catch((error: unknown) => {
        yjsLog.error(`Failed to evict idle document ${doc.name}`, error);
      });
    }, this.idleCleanupMs);
    this.idleTimers.set(doc.name, timer);
  }

  private cancelIdleCleanup(documentId: string): void {
    const timer = this.idleTimers.get(documentId);
    if (timer) {
      clearTimeout(timer);
      this.idleTimers.delete(documentId);
    }
  }

  /**
   * Evict an idle doc unless it may hold what the project's store does not:
   * then the copy in memory is the only one the server has.
   */
  private async evictStoredDocument(doc: WSSharedDoc): Promise<void> {
    const isIdle = () => this.docs.get(doc.name) === doc && doc.conns.size === 0;
    const projectKey = this.projectKeyOf(doc.name);
    if (!isIdle() || !projectKey) return;
    await this.earlierWritesDone(projectKey);
    if (!isIdle()) return;
    if (this.damagedStores.has(projectKey)) {
      this.scheduleIdleCleanup(doc);
      return;
    }
    await this.evictIdleDocument(doc);
  }

  /** Destroy an idle doc and, if it was the project's last one, close the LevelDB handle. */
  private async evictIdleDocument(doc: WSSharedDoc): Promise<void> {
    if (doc.awarenessChangeListener) {
      doc.awareness.off('update', doc.awarenessChangeListener);
      doc.awarenessChangeListener = undefined;
    }
    doc.awareness.destroy();
    doc.doc.destroy();
    this.docs.delete(doc.name);
    this.pendingSinceCompact.delete(doc.name);
    yjsLog.debug(`Document ${doc.name} cleaned up after inactivity`);

    // Only close persistence if NO documents from this project are active
    // or still loading.
    const projectKey = this.projectKeyOf(doc.name);
    if (projectKey) await this.closePersistenceIfUnused(projectKey);
  }

  /**
   * Build a fresh shared doc, wire awareness relaying, load persisted state
   * and publish it to `docs`. Only ever called via `getDocument`.
   *
   * Rejects an id that is not `username:projectSlug:docName` before building
   * anything: such a document could not be persisted, and every helper that
   * looks documents up by project would have to step around it.
   */
  private async createDocument(documentId: string): Promise<WSSharedDoc> {
    if (!parseDocumentId(documentId)) {
      throw new Error(`Invalid documentId format: ${documentId}`);
    }
    const ydoc = new Y.Doc();
    const awareness = new awarenessProtocol.Awareness(ydoc);
    // The server itself is not an awareness participant — Yjs creates a
    // default local state, so remove it to avoid broadcasting a phantom
    // client to every peer, and stop the timer that would renew it.
    awareness.setLocalState(null);
    stopAwarenessInterval(awareness);

    const sharedDoc: WSSharedDoc = {
      name: documentId,
      doc: ydoc,
      awareness,
      conns: new Map(),
      wsUserIds: new Map(),
    };

    // Track which client IDs each socket is responsible for so we can
    // evict their awareness state on disconnect.
    const onAwarenessChange = (
      { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
      origin: unknown
    ) => {
      const controlledIds = sharedDoc.conns.get(origin as YjsSocket);
      if (controlledIds) {
        for (const clientId of [...added, ...updated]) {
          // Transfer ownership to the current socket so an older connection
          // can't remove this live client's presence during disconnect cleanup.
          for (const [conn, ids] of sharedDoc.conns) {
            if (conn !== origin) {
              ids.delete(clientId);
            }
          }
          controlledIds.add(clientId);
        }
        for (const clientId of removed) controlledIds.delete(clientId);
      }
      // Broadcast the awareness change (including removals) to every other
      // peer so they unmount the ghost user immediately. The listener runs
      // inside whatever changed the awareness (a message, a disconnect), so a
      // failure is logged here rather than passed on to it.
      try {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, messageAwareness);
        const changedClients = [...added, ...updated, ...removed];
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(awareness, changedClients)
        );
        const message = encoding.toUint8Array(encoder);
        this.broadcastMessage(sharedDoc, message, origin);
      } catch (error) {
        yjsLog.error(`Error relaying an awareness change for ${documentId}`, error);
      }
    };
    awareness.on('update', onAwarenessChange);
    sharedDoc.awarenessChangeListener = onAwarenessChange;

    // Set up persistence
    await this.setupPersistence(documentId, ydoc);

    if (parseTrackableElementId(documentId)) sharedDoc.words = new WordLedger(ydoc);

    this.docs.set(documentId, sharedDoc);
    return sharedDoc;
  }

  /**
   * Setup LevelDB persistence for a document
   */
  private async setupPersistence(documentId: string, ydoc: Y.Doc) {
    // documentId format: username:projectSlug:docName (checked by createDocument)
    const parsed = parseDocumentId(documentId);
    if (!parsed) {
      throw new Error(`Invalid documentId format: ${documentId}`);
    }
    const projectKey = documentProjectKey(parsed);

    // One persistence instance per PROJECT (not per document!)
    const persistence = await this.getPersistenceForProject(parsed.projectOwner, parsed.slug);

    // Load existing state from persistence for THIS specific document
    try {
      // y-leveldb catches its own errors and resolves null, so a failed
      // read looks like an empty document. Serving that would show clients
      // a blank document; fail the load instead so it can be retried.
      const persistedState = await readPersisted(persistence, documentId);

      if (persistedState.store.clients.size > 0) {
        // Apply persisted state to the document
        const stateVector = Y.encodeStateVector(ydoc);
        const diff = Y.encodeStateAsUpdate(persistedState, stateVector);
        Y.applyUpdate(ydoc, diff);
      }

      // Listen for updates - broadcast to connected clients AND persist.
      // Broadcast runs first (synchronous, always safe — the update is already
      // applied to the in-memory Y.Doc) so live collaboration continues even
      // during a LevelDB outage.
      ydoc.on('update', (update: Uint8Array, origin: unknown) => {
        const sharedDoc = this.docs.get(documentId);
        if (sharedDoc && sharedDoc.conns.size > 0) {
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, messageSync);
          syncProtocol.writeUpdate(encoder, update);
          const message = encoding.toUint8Array(encoder);
          this.broadcastMessage(sharedDoc, message, origin);
        }
        void this.storeChange(projectKey, documentId, update);
      });
    } catch (error) {
      yjsLog.error('Error loading persisted state', error);
      throw error;
    }
  }

  /**
   * Store one change of a document. Never rejects: a change that can't be
   * stored stays in memory until the store is renewed.
   */
  private async storeChange(
    projectKey: string,
    documentId: string,
    update: Uint8Array
  ): Promise<void> {
    if (this.damagedStores.get(projectKey)?.isWaiting) return;
    try {
      const persistence = this.persistences.get(projectKey);
      if (!persistence) throw new Error(`No persistence available for project ${projectKey}`);
      await writePersisted(persistence, documentId, update);
      this.compactWhenDue(projectKey, documentId, persistence);
    } catch (error) {
      this.noteFailedWrite(projectKey, documentId, error);
    }
  }

  /**
   * Fire-and-forget compaction: merge the accumulated incremental rows into
   * one so on-disk size tracks content, not edit history. The counter resets
   * before firing (optimistic, like the DO path) so a burst triggers exactly
   * one flush; y-leveldb's transaction chain serializes it against concurrent
   * storeUpdates, and a rejection only defers compaction to the next batch.
   */
  private compactWhenDue(
    projectKey: string,
    documentId: string,
    persistence: LeveldbPersistence
  ): void {
    const pending = (this.pendingSinceCompact.get(documentId) ?? 0) + 1;
    if (pending < LEVELDB_COMPACT_THRESHOLD) {
      this.pendingSinceCompact.set(documentId, pending);
      return;
    }
    this.pendingSinceCompact.set(documentId, 0);
    void compactPersisted(persistence, documentId).then(
      () => yjsLog.debug(`Compacted LevelDB updates for ${documentId}`),
      // Compacting writes too, and can break off half-way like any write.
      (error: unknown) => this.noteFailedWrite(projectKey, documentId, error)
    );
  }

  /** Remember that a write failed, and see to it that the project's store is renewed. */
  private noteFailedWrite(projectKey: string, documentId: string, error: unknown): void {
    const damage = this.damagedStores.get(projectKey);
    if (damage) {
      damage.isWaiting = true;
      return;
    }
    yjsLog.error(
      `Could not store a change of ${documentId}. The changes of ${projectKey} are kept in memory until its store takes them again, and are lost if the server stops before that`,
      error
    );
    const found: StoreDamage = { isWaiting: true, tries: 0 };
    this.damagedStores.set(projectKey, found);
    this.scheduleRenewal(projectKey, found);
  }

  private scheduleRenewal(projectKey: string, damage: StoreDamage): void {
    const pause = Math.min(this.renewalPauseMs * 2 ** damage.tries, MAX_RENEWAL_PAUSE_MS);
    damage.timer = setTimeout(() => void this.tryRenewal(projectKey, damage), pause);
  }

  /** Renew a damaged store now, or join the try that is running. Never rejects. */
  private tryRenewal(projectKey: string, damage: StoreDamage): Promise<void> {
    clearTimeout(damage.timer);
    damage.renewal ??= this.runRenewal(projectKey, damage).finally(() => {
      damage.renewal = undefined;
    });
    return damage.renewal;
  }

  private async runRenewal(projectKey: string, damage: StoreDamage): Promise<void> {
    damage.tries++;
    try {
      await this.renewStore(projectKey, damage);
      yjsLog.info(`The store of ${projectKey} takes changes again, and has all that were waiting`);
      this.damagedStores.delete(projectKey);
    } catch (error) {
      // Not when the project was renamed or deleted in the meantime.
      if (this.damagedStores.get(projectKey) !== damage) return;
      if (damage.tries === 1 || damage.tries % 10 === 0) {
        yjsLog.warn(`The store of ${projectKey} takes no changes yet (try ${damage.tries})`, {
          error: String(error),
        });
      }
      this.scheduleRenewal(projectKey, damage);
    }
  }

  /**
   * Open a damaged store again and write every document of the project that is
   * in memory, whole: not only those whose writes failed, because the store
   * loses what was written behind the broken record too. Rejects if not
   * everything is stored.
   */
  private async renewStore(projectKey: string, damage: StoreDamage): Promise<void> {
    const [username, slug] = projectKey.split(':');
    const wholeState = (doc: WSSharedDoc) => Y.encodeStateAsUpdate(doc.doc);

    // Opening a store writes, so on a full disk it fails, and then the
    // project's other documents could not even be read any more.
    const bytes = this.documentsOf(projectKey).reduce(
      (sum, doc) => sum + wholeState(doc).length,
      0
    );
    await fileStorageService.assertProjectWritable(username, slug, LEVELDB_LOG_BYTES + 2 * bytes);

    // Documents that are being loaded read from the open store. The last look
    // for them and the closing are one step, so none can start in between.
    const loading = this.loadsOf(projectKey);
    if (loading.length > 0) {
      await Promise.allSettled(loading);
      return this.renewStore(projectKey, damage);
    }
    this.assertRenewalWanted(projectKey, damage);
    await this.releasePersistence(projectKey);
    this.assertRenewalWanted(projectKey, damage);
    const persistence = await this.getPersistenceForProject(username, slug);

    // From here on changes go into the new store. What came before is in the
    // whole states, one at a time: y-leveldb runs its transactions in order.
    damage.isWaiting = false;
    await forEachSequential(this.documentsOf(projectKey), async (doc) => {
      await writePersisted(persistence, doc.name, wholeState(doc));
      // The next change merges all that is stored of it into one row.
      this.pendingSinceCompact.set(doc.name, LEVELDB_COMPACT_THRESHOLD);
    }).catch((error: unknown) => {
      damage.isWaiting = true;
      throw error;
    });
    await this.earlierWritesDone(projectKey);
    this.assertRenewalWanted(projectKey, damage);
    if (damage.isWaiting) throw new Error('A write failed again');
  }

  /** Throws if the project was renamed or deleted since its store was damaged. */
  private assertRenewalWanted(projectKey: string, damage: StoreDamage): void {
    if (this.damagedStores.get(projectKey) !== damage) throw new Error('No longer needed');
  }

  /**
   * Renew a damaged store at once, for a caller that is about to close the
   * project's documents. Rejects if there are still changes that only the
   * memory holds.
   */
  private async storeEverything(projectKey: string): Promise<void> {
    await this.earlierWritesDone(projectKey);
    const damage = this.damagedStores.get(projectKey);
    if (damage) await this.tryRenewal(projectKey, damage);
    if (this.damagedStores.has(projectKey)) {
      throw new Error(`Changes of ${projectKey} could not be stored yet`);
    }
  }

  /** Give up renewing a store, because the project's documents leave the memory. */
  private async abandonRenewal(projectKey: string): Promise<void> {
    const damage = this.damagedStores.get(projectKey);
    if (!damage) return;
    clearTimeout(damage.timer);
    this.damagedStores.delete(projectKey);
    // A try that is running opens no store any more after this. Wait for its end.
    await damage.renewal;
  }

  /**
   * Get all elements for a project from its Yjs document
   */
  async getElements(username: string, projectSlug: string): Promise<Element[]> {
    const docId = `${username}:${projectSlug}:elements/`;
    const sharedDoc = await this.getDocument(docId);

    // Elements are stored in a Y.Array named 'elements'
    const elementsArray = sharedDoc.doc.getArray<OrderedRow>('elements');

    // As the app reads them
    return readElementRows(elementsArray).map((row) =>
      this.normalizeElement(row as unknown as Record<string, unknown>)
    );
  }

  /**
   * The name of the element whose text a document holds, or null when there is
   * none. Also null once the document has been closed because its project was
   * deleted or got another address: looking there would create an empty store.
   */
  async elementNameFor(sharedDoc: WSSharedDoc): Promise<string | null> {
    const address = parseDocumentId(sharedDoc.name);
    if (!address || this.docs.get(sharedDoc.name) !== sharedDoc) return null;
    const elementId = parseTrackableElementId(sharedDoc.name);
    const elements = await this.getElements(address.projectOwner, address.slug);
    return elements.find(({ id }) => id === elementId)?.name ?? null;
  }

  /**
   * Read the current revision token for a set of documents in one pass.
   *
   * Opens (or reuses) the project's LevelDB handle and reads each document's
   * newest update with a single reverse scan — no document is loaded and no
   * update history is replayed, so this is cheap enough to call on every bulk
   * sync and whenever a project is opened. A document that has never been
   * persisted returns `revision: null` (nothing to pull); a read failure is
   * reported as `unknown` so the client falls back to syncing it rather than
   * skipping it.
   *
   * The handle is only opened for the duration of the call when this project
   * had no live document (an idle project would otherwise hold a LevelDB
   * handle open forever).
   */
  async getDocumentRevisions(
    username: string,
    projectSlug: string,
    documentIds: string[]
  ): Promise<DocumentRevisionEntry[]> {
    if (documentIds.length === 0) return [];

    const projectKey = `${username}:${projectSlug}`;
    const openedHere = !this.persistences.has(projectKey);
    const persistence = await this.getPersistenceForProject(username, projectSlug);
    const { getLevelUpdatesEntries } = await loadLeveldbModule();

    try {
      const readRevision = async (docName: string): Promise<string[]> => {
        const newest = await persistence._transact((db) =>
          getLevelUpdatesEntries(db, docName, { reverse: true, limit: 1 })
        );
        // `_transact` swallows a thrown callback error and resolves `null`.
        // That is "couldn't tell, so sync it", never "nothing to pull".
        if (!Array.isArray(newest)) throw new TypeError(`Could not read the updates of ${docName}`);
        return newest.map(revisionOf);
      };

      const entries: DocumentRevisionEntry[] = [];
      // Sequential: LevelDB transactions on one persistence handle run in order.
      await forEachSequential(documentIds, async (documentId) => {
        try {
          // Browser clients join y-websocket with an empty room name, so a
          // document edited over the WebSocket is persisted as `<id>/` (see
          // "Yjs Document ID Trailing Slash" in AGENTS.md), while MCP and other
          // backend writers may use the bare `<id>`. The two count on their
          // own, so the token holds both and moves when either one does.
          const bareName = stripTrailingSlashes(documentId);
          const [slashed, bare] = await Promise.all([
            readRevision(`${bareName}/`),
            readRevision(bareName),
          ]);
          // Null when it was never persisted under either name.
          entries.push({ documentId, revision: [...slashed, ...bare].join('/') || null });
        } catch (error) {
          yjsLog.warn(`Failed to read revision for ${documentId}`, {
            error: String(error),
          });
          entries.push({ documentId, revision: null, unknown: true });
        }
      });
      return entries;
    } finally {
      // Close a handle we opened ourselves unless a document from this project
      // is (or has just become) live in memory — that path reuses this handle.
      if (openedHere) {
        await this.closePersistenceIfUnused(projectKey);
      }
    }
  }

  /**
   * The project's documents that are only known to be in memory, because a
   * write failed since the project's store was opened.
   */
  async getUnsavedDocuments(username: string, projectSlug: string): Promise<string[]> {
    const projectKey = `${username}:${projectSlug}`;
    await this.earlierWritesDone(projectKey);
    if (!this.damagedStores.has(projectKey)) return [];
    return this.documentsOf(projectKey).map((doc) => stripTrailingSlashes(doc.name));
  }

  /**
   * Resolves when the writes so far are done, and a failed one is noted.
   * y-leveldb runs its transactions in order, so this one is after them.
   */
  private async earlierWritesDone(projectKey: string): Promise<void> {
    await this.persistences
      .get(projectKey)
      ?._transact(() => new Promise<void>((done) => setImmediate(done)));
  }

  /**
   * Return the project's LevelDB persistence handle, creating it if absent.
   * Document loads and the revision manifest share this one handle.
   *
   * Nothing is awaited between looking the handle up and storing a new one.
   * A client opening a project connects many sockets at once, and each first
   * open used to build its own LevelDB on the same path. Only one of them can
   * take the LevelDB lock, so when one that failed to open was left in the
   * map, every update for the project was silently dropped ("Database is not
   * open"). A handle that is still closing holds the lock too: wait for it.
   */
  private async getPersistenceForProject(
    username: string,
    projectSlug: string
  ): Promise<LeveldbPersistence> {
    const projectKey = `${username}:${projectSlug}`;
    const LeveldbPersistenceCtor = await loadLeveldbPersistence();
    const closing = this.closingPersistences.get(projectKey);
    if (closing && !this.persistences.has(projectKey)) {
      await closing;
      return this.getPersistenceForProject(username, projectSlug);
    }

    let persistence = this.persistences.get(projectKey);
    if (!persistence) {
      const dbPath = path.join(fileStorageService.getProjectPath(username, projectSlug), '.yjs');
      persistence = new LeveldbPersistenceCtor(dbPath);
      this.persistences.set(projectKey, persistence);
      this.openings.set(persistence, this.openPersistence(projectKey, persistence, dbPath));
    }
    await this.openings.get(persistence);
    return persistence;
  }

  /**
   * Open a new store. y-leveldb does that by itself, but when it fails only
   * says later that it can't read from it, and never why: another server that
   * uses the same folder, files of another user, a full disk. A store that did
   * not open is not kept, so the next caller tries again.
   */
  private async openPersistence(
    projectKey: string,
    persistence: LeveldbPersistence,
    dbPath: string
  ): Promise<void> {
    const failure = await persistence._transact(async (db) => {
      try {
        await (db as { open(): Promise<void> }).open();
        return null;
      } catch (error) {
        return { reason: error instanceof Error && error.cause ? error.cause : error };
      }
    });
    if (!failure) return;
    const { reason } = failure;
    if (this.persistences.get(projectKey) === persistence) this.persistences.delete(projectKey);
    yjsLog.error(`Could not open the LevelDB store at ${dbPath}`, reason);
    throw new Error(`The store of ${projectKey} could not be opened`, { cause: reason });
  }

  /**
   * Take a project's LevelDB handle out of use and close it. It leaves
   * `persistences` at once, so no caller can pick up a handle that is
   * closing, and stays in `closingPersistences` until its lock is released.
   * Rejects when the close fails.
   */
  private releasePersistence(projectKey: string): Promise<void> {
    const persistence = this.persistences.get(projectKey);
    if (!persistence) return Promise.resolve();
    this.persistences.delete(projectKey);
    const closed = persistence.destroy();
    const released: Promise<void> = closed
      .catch(() => undefined)
      .finally(() => {
        if (this.closingPersistences.get(projectKey) === released) {
          this.closingPersistences.delete(projectKey);
        }
      });
    this.closingPersistences.set(projectKey, released);
    return closed;
  }

  /**
   * Close a project's LevelDB handle if no live or in-flight document still
   * references it: after the last document is evicted, and after a read-only
   * manifest call ({@link getDocumentRevisions}) so it does not leak an idle
   * handle.
   *
   * `pendingLoads` is checked alongside `docs`: a document being loaded by a
   * concurrent `getDocument` has not published to `docs` yet but is already
   * using this project's handle inside `setupPersistence`, so destroying the
   * handle here would break that load.
   */
  private async closePersistenceIfUnused(projectKey: string): Promise<void> {
    const isUsed = this.documentsOf(projectKey).length > 0 || this.loadsOf(projectKey).length > 0;
    if (isUsed || !this.persistences.has(projectKey)) return;
    try {
      await this.releasePersistence(projectKey);
      yjsLog.debug(`Closed LevelDB persistence for project ${projectKey}`);
    } catch (error) {
      yjsLog.warn(`Error closing persistence for project ${projectKey}`, {
        error: String(error),
      });
    }
  }

  /**
   * Coerce an unknown value to a primitive string, returning '' for objects or
   * symbols (which cannot be coerced to strings via template literals).
   */
  private coerceFieldString(value: unknown): string {
    if (typeof value === 'string') return value;
    if (typeof value === 'object' || typeof value === 'symbol') return '';
    if (value == null) return '';
    // value is narrowed to number | bigint | boolean here
    return (value as number | bigint | boolean).toString();
  }

  /**
   * Normalize a raw Yjs record into a typed Element with coercion and fallbacks.
   */
  private normalizeElement(elem: Record<string, unknown>): Element {
    return {
      id: this.coerceFieldString(elem.id),
      name: this.coerceFieldString(elem.name),
      type: (elem.type as ElementType) ?? 'ITEM',
      parentId: this.coerceNullableString(elem.parentId),
      order: Number(elem.order ?? 0),
      level: Number(elem.level ?? 0),
      expandable: Boolean(elem.expandable ?? false),
      version: Number(elem.version ?? 1),
      schemaId: this.coerceOptionalString(elem.schemaId),
      metadata: (elem.metadata as Record<string, string>) ?? {},
    };
  }

  /** Coerce a raw value to string, returning null for empty/whitespace-only values. */
  private coerceNullableString(value: unknown): string | null {
    if (value == null) return null;
    const str = coerceToString(value);
    return str.trim() === '' ? null : str;
  }

  /** Coerce a raw value to a trimmed string, returning undefined for empty/missing values. */
  private coerceOptionalString(value: unknown): string | undefined {
    if (value == null) return undefined;
    const str = coerceToString(value);
    return str.trim() === '' ? undefined : str;
  }

  /**
   * Handle WebSocket connection for a document - returns the doc for message handling
   */
  async handleConnection(
    ws: YjsSocket,
    documentId: string,
    _userId?: string
  ): Promise<WSSharedDoc> {
    const doc = await this.getDocument(documentId);

    // Add connection (and cancel any idle-eviction timer armed while headless)
    doc.conns.set(ws, new Set());
    this.cancelIdleCleanup(doc.name);

    // Send initial sync
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageSync);
    syncProtocol.writeSyncStep1(encoder, doc.doc);
    ws.send(encoding.toUint8Array(encoder));

    // Send awareness states (user identity is broadcast by the client, not the
    // server — setting it server-side would overwrite clients' own state and
    // leak whichever user connected most recently into everyone's awareness).
    // Awareness is best-effort: a socket that does not get it still syncs.
    const awarenessStates = doc.awareness.getStates();
    if (awarenessStates.size > 0) {
      try {
        const encoder2 = encoding.createEncoder();
        encoding.writeVarUint(encoder2, messageAwareness);
        encoding.writeVarUint8Array(
          encoder2,
          awarenessProtocol.encodeAwarenessUpdate(doc.awareness, Array.from(awarenessStates.keys()))
        );
        ws.send(encoding.toUint8Array(encoder2));
      } catch (error) {
        yjsLog.error(`Could not send awareness states for ${documentId}`, error);
      }
    }

    return doc;
  }

  /**
   * Associate an authenticated userId with a WebSocket on the given document.
   * Called after a successful auth handshake so update listeners can attribute
   * element-CRUD mutations to the correct user.
   */
  registerUserConnection(ws: YjsSocket, documentId: string, userId: string): void {
    const doc = this.docs.get(documentId);
    if (doc) doc.wsUserIds.set(ws, userId);
  }

  /**
   * Close every live socket `userId` holds on any document of the project.
   *
   * Access is resolved once when a socket authenticates and then cached for
   * the life of the connection, so removing a collaborator or changing their
   * role had no effect on sessions already open. Closing the sockets forces
   * a reconnect, which re-runs the access check: a removed user is refused
   * (permanent code, y-websocket stops retrying); a re-roled user reconnects
   * with the new canWrite (transient code).
   *
   * Returns the number of sockets closed.
   */
  revokeUserAccess(
    username: string,
    slug: string,
    userId: string,
    reason: 'removed' | 'changed'
  ): number {
    const projectKey = `${username}:${slug}`;
    let closed = 0;
    for (const [docId, doc] of this.docs) {
      if (this.projectKeyOf(docId) !== projectKey) continue;
      for (const [ws, wsUserId] of doc.wsUserIds) {
        if (wsUserId === userId && this.closeRevokedSocket(ws, reason, `${userId} on ${docId}`)) {
          closed++;
        }
      }
    }
    if (closed > 0) {
      yjsLog.info(`Closed ${closed} socket(s) for user ${userId} on ${projectKey} (${reason})`);
    }
    return closed;
  }

  /**
   * Close every live socket `userId` holds on any project, after all of the
   * user's sessions were revoked (password change, disable, unapprove,
   * account deletion). The transient access-changed code makes the client
   * reconnect, and the reconnect's auth check refuses the revoked token.
   *
   * Returns the number of sockets closed.
   */
  closeUserSockets(userId: string): number {
    let closed = 0;
    for (const [docId, doc] of this.docs) {
      for (const [ws, wsUserId] of doc.wsUserIds) {
        if (
          wsUserId === userId &&
          this.closeRevokedSocket(ws, 'changed', `${userId} on ${docId}`)
        ) {
          closed++;
        }
      }
    }
    if (closed > 0) {
      yjsLog.info(`Closed ${closed} socket(s) for user ${userId} (sessions revoked)`);
    }
    return closed;
  }

  /**
   * Close one revoked socket. A removed user gets the permanent forbidden
   * code (y-websocket stops retrying); a re-roled user gets the transient
   * access-changed code so the client reconnects with its new permissions.
   * Returns false if the close itself threw.
   */
  private closeRevokedSocket(ws: YjsSocket, reason: 'removed' | 'changed', label: string): boolean {
    try {
      if (reason === 'removed') {
        ws.send('access-denied:forbidden');
        ws.close(WS_CLOSE_FORBIDDEN, 'Access revoked');
      } else {
        ws.close(WS_CLOSE_ACCESS_CHANGED, 'Access changed');
      }
      return true;
    } catch (error) {
      yjsLog.error(`Error closing socket for ${label}`, error);
      return false;
    }
  }

  /**
   * Remove the WebSocket→userId association for a disconnecting connection.
   */
  unregisterUserConnection(ws: YjsSocket, documentId: string): void {
    const doc = this.docs.get(documentId);
    if (doc) doc.wsUserIds.delete(ws);
  }

  /**
   * Attach element-change diffing to an `elements/` shared doc so that
   * creates, renames, and deletes emit `activity_events` rows. Idempotent —
   * calling it again for the same `documentId` is a no-op if an observer is
   * already registered (the snapshot will already exist).
   *
   * Must be called after the doc is loaded (i.e. after the first
   * `handleConnection` call for this documentId).
   */
  watchElementsDoc(documentId: string, projectId: string, db: DatabaseInstance): void {
    const sharedDoc = this.docs.get(documentId);
    if (!sharedDoc) return;
    // Already watching — don't attach a second listener.
    if (sharedDoc.elementSnapshot !== undefined) return;

    // Seed the initial snapshot from the current state.
    sharedDoc.elementSnapshot = this.buildElementSnapshot(sharedDoc.doc);

    sharedDoc.doc.on('update', (_update: Uint8Array, origin: unknown) => {
      const snapshot = sharedDoc.elementSnapshot!;
      const userId = sharedDoc.wsUserIds.get(origin as YjsSocket) ?? null;
      if (!userId) return; // Ignore server-originated updates (persistence replay etc.)

      const newSnapshot = this.buildElementSnapshot(sharedDoc.doc);
      void this.emitElementDiffEvents(snapshot, newSnapshot, projectId, userId, db);
      sharedDoc.elementSnapshot = newSnapshot;
    });
  }

  /** Read the elements and the Trash; empty when the document can't be read. */
  private buildElementSnapshot(doc: Y.Doc): ElementsSnapshot {
    try {
      return readElementsSnapshot(doc);
    } catch (err) {
      yjsLog.debug(`Failed to build element snapshot: ${String(err)}`);
      return { elements: new Map(), trashRoots: new Map() };
    }
  }

  /**
   * Diff two element snapshots and fire activity events for any changes.
   * Best-effort — failures are logged and swallowed.
   */
  private async emitElementDiffEvents(
    prev: ElementsSnapshot,
    next: ElementsSnapshot,
    projectId: string,
    userId: string,
    db: DatabaseInstance
  ): Promise<void> {
    try {
      // Sequential: activity rows are written in a stable order, and the first
      // failure stops the remaining writes (best-effort, logged below).
      await forEachSequential(elementActivityBetween(prev, next), async (event) => {
        await activityService.record(db, { projectId, userId, ...event });
      });
    } catch (err) {
      yjsLog.error('Failed to emit element diff activity events', err, { projectId, userId });
    }
  }

  /**
   * Apply one sync or awareness message from `ws` to its document and send
   * any reply. A message outside the limits in `utils/yjs-message-limits.ts`
   * is dropped before anything is applied.
   */
  handleMessage(ws: YjsSocket, doc: WSSharedDoc, message: Buffer) {
    try {
      if (!isYjsMessageWithinLimits(message)) {
        yjsLog.warn(
          `Dropped a message for ${doc.name} that does not decode or nests values more than ${MAX_YJS_JSON_DEPTH} levels deep`
        );
        return;
      }
      const decoder = decoding.createDecoder(message);
      const messageType = decoding.readVarUint(decoder);

      switch (messageType) {
        case messageSync: {
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, messageSync);
          syncProtocol.readSyncMessage(decoder, encoder, doc.doc, ws);

          // Send response
          if (encoding.length(encoder) > 1) {
            ws.send(encoding.toUint8Array(encoder));
          }
          break;
        }

        case messageAwareness:
          // applyAwarenessUpdate triggers the `update` listener installed in
          // getDocument(), which both tracks controlled client IDs for this
          // socket and broadcasts to peers — so we must NOT double-broadcast
          // here.
          awarenessProtocol.applyAwarenessUpdate(
            doc.awareness,
            decoding.readVarUint8Array(decoder),
            ws
          );
          break;
      }
    } catch (error) {
      yjsLog.error('Error handling message', error);
    }
  }

  /**
   * Handle disconnection - call this from WebSocket onClose handler
   */
  handleDisconnect(ws: YjsSocket, doc: WSSharedDoc) {
    doc.words?.leave(ws);

    // Remove awareness states controlled by this socket so other peers stop
    // seeing the disconnected user. Without this, refreshing a tab stacks up
    // ghost presence indicators for each previous connection.
    const controlledIds = doc.conns.get(ws);
    if (controlledIds && controlledIds.size > 0) {
      awarenessProtocol.removeAwarenessStates(doc.awareness, Array.from(controlledIds), null);
    }
    doc.conns.delete(ws);

    // Keep the document in memory for a grace period after the last socket
    // leaves so a quick reconnect does not reload it from LevelDB.
    if (doc.conns.size === 0) {
      this.scheduleIdleCleanup(doc);
    }
  }

  /**
   * Broadcast message to all connections except sender
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- WebSocket type varies by runtime (Bun vs Node)
  private broadcastMessage(doc: WSSharedDoc, message: Uint8Array, exclude?: any) {
    doc.conns.forEach((_, conn) => {
      if (conn !== exclude) {
        try {
          conn.send(message);
        } catch (error) {
          yjsLog.error('Error broadcasting message', error);
        }
      }
    });
  }

  /**
   * Store what is only in memory, close all connections and cleanup
   */
  async cleanup() {
    for (const timer of this.idleTimers.values()) clearTimeout(timer);
    this.idleTimers.clear();
    // What only the memory holds is stored now or never.
    const projectKeys = new Set([...this.persistences.keys(), ...this.damagedStores.keys()]);
    await Promise.all(
      Array.from(projectKeys, async (projectKey) => {
        try {
          await this.storeEverything(projectKey);
        } catch (error) {
          yjsLog.error(`Closing ${projectKey} loses what could not be stored`, error);
          await this.abandonRenewal(projectKey);
        }
      })
    );
    // Close all WebSocket connections
    this.docs.forEach((doc) => {
      doc.conns.forEach((_, ws) => {
        try {
          ws.close();
        } catch (error) {
          yjsLog.error('Error closing WebSocket', error);
        }
      });
      if (doc.awarenessChangeListener) {
        doc.awareness.off('update', doc.awarenessChangeListener);
      }
      doc.awareness.destroy();
      doc.doc.destroy();
    });

    // Close all persistence connections (one per project), and wait for any
    // that were already closing
    const persistenceCleanups = Array.from(this.persistences.keys()).map(async (projectKey) => {
      try {
        await this.releasePersistence(projectKey);
        yjsLog.debug(`Closed persistence for project ${projectKey}`);
      } catch (error) {
        yjsLog.error(`Error closing persistence for project ${projectKey}`, error);
      }
    });

    await Promise.all([...persistenceCleanups, ...this.closingPersistences.values()]);

    this.docs.clear();
    this.persistences.clear();
    this.pendingSinceCompact.clear();
    for (const damage of this.damagedStores.values()) clearTimeout(damage.timer);
    this.damagedStores.clear();
  }

  /**
   * First step of a project rename: close the project's sockets and
   * documents and release its LevelDB handle, so the project directory (which
   * holds the store) can be moved. {@link renameProjectDocuments} then renames
   * the documents inside the moved store (see project-data.service.ts).
   */
  async renameProject(username: string, oldSlug: string, newSlug: string): Promise<void> {
    const oldProjectKey = `${username}:${oldSlug}`;
    const newProjectKey = `${username}:${newSlug}`;

    yjsLog.info(`Renaming project: ${oldProjectKey} -> ${newProjectKey}`);
    await this.storeEverything(oldProjectKey);
    await this.teardownProject(oldProjectKey, 'Project renamed');
    yjsLog.info(`Project rename complete: ${oldProjectKey} -> ${newProjectKey}`);
  }

  /**
   * Rename a project's documents inside its LevelDB store, which lives in the
   * project directory of `directorySlug`. LevelDB keys every document by its
   * full id (`username:slug:docId`, and `…/` for documents edited over a
   * WebSocket), so once the directory has moved to a new slug the documents
   * must move to names under that slug too, or the project opens empty.
   *
   * Each document's state is written under its new name before the old name
   * is cleared. If a document fails, the ones already moved are moved back
   * before the error is rethrown. The store is closed afterwards.
   */
  async renameProjectDocuments(move: {
    username: string;
    directorySlug: string;
    fromSlug: string;
    toSlug: string;
  }): Promise<void> {
    const { username, directorySlug, fromSlug, toSlug } = move;
    const persistence = await this.getPersistenceForProject(username, directorySlug);
    try {
      const count = await this.moveDocumentNames(
        persistence,
        `${username}:${fromSlug}:`,
        `${username}:${toSlug}:`
      );
      yjsLog.info(`Renamed ${count} document(s) from ${username}:${fromSlug} to ${toSlug}`);
    } finally {
      await this.teardownProject(`${username}:${directorySlug}`, 'Project renamed');
    }
  }

  /** Move every document named `fromPrefix…` to `toPrefix…`; returns how many. */
  private async moveDocumentNames(
    persistence: LeveldbPersistence,
    fromPrefix: string,
    toPrefix: string
  ): Promise<number> {
    const names = (await persistence.getAllDocNames()).filter((name) =>
      name.startsWith(fromPrefix)
    );
    const moved: string[] = [];
    try {
      // One at a time: each document is loaded whole into memory.
      await forEachSequential(names, async (name) => {
        const target = `${toPrefix}${name.slice(fromPrefix.length)}`;
        await this.copyDocumentState(persistence, name, target);
        moved.push(name);
        await persistence.clearDocument(name);
      });
    } catch (error) {
      // Put back what moved, one at a time like the move itself.
      await forEachSequential(moved, async (name) => {
        const target = `${toPrefix}${name.slice(fromPrefix.length)}`;
        try {
          await this.copyDocumentState(persistence, target, name);
          await persistence.clearDocument(target);
        } catch (restoreError) {
          yjsLog.error(`Could not move ${target} back to ${name}`, restoreError);
        }
      });
      throw error;
    }
    return names.length;
  }

  /** Merge the stored state of document `from` into document `to`. */
  private async copyDocumentState(
    persistence: LeveldbPersistence,
    from: string,
    to: string
  ): Promise<void> {
    // Both calls throw on a LevelDB error, so a failed copy stops the
    // rename before the source is cleared.
    const doc = await readPersisted(persistence, from);
    try {
      await writePersisted(persistence, to, Y.encodeStateAsUpdate(doc));
    } finally {
      doc.destroy();
    }
  }

  /**
   * Release everything this service holds for a project that is being
   * deleted: close its sockets, destroy the in-memory docs and close the
   * LevelDB handle so the caller can remove the project directory (the
   * `.yjs` store lives inside it). Without this, deleting a project left its
   * documents on disk and a project re-created under the same slug adopted
   * them.
   */
  async destroyProject(username: string, slug: string): Promise<void> {
    const projectKey = `${username}:${slug}`;
    yjsLog.info(`Destroying project documents: ${projectKey}`);
    await this.teardownProject(projectKey, 'Project deleted');
  }

  /**
   * Close sockets, destroy docs and release the persistence handle for one
   * project (`username:slug`). Shared by rename and delete.
   */
  private async teardownProject(projectKey: string, closeReason: string): Promise<void> {
    // Close any documents from the project and remove them from the map
    const docsToRemove: string[] = [];
    this.docs.forEach((doc, docId) => {
      if (this.projectKeyOf(docId) === projectKey) {
        doc.conns.forEach((_, ws) => {
          try {
            ws.close(1000, closeReason);
          } catch (error) {
            yjsLog.error(`Error closing WebSocket (${closeReason})`, error);
          }
        });
        if (doc.awarenessChangeListener) {
          doc.awareness.off('update', doc.awarenessChangeListener);
        }
        doc.awareness.destroy();
        doc.doc.destroy();
        docsToRemove.push(docId);
      }
    });

    for (const docId of docsToRemove) {
      this.cancelIdleCleanup(docId);
      this.docs.delete(docId);
      this.pendingSinceCompact.delete(docId);
    }
    await this.abandonRenewal(projectKey);

    // Close the LevelDB handle last, after no doc can write to it any more,
    // and wait for one an idle eviction was already closing: the caller moves
    // or deletes the directory the store lives in.
    if (this.persistences.has(projectKey)) {
      try {
        await this.releasePersistence(projectKey);
        yjsLog.debug(`Closed persistence for ${projectKey}`);
      } catch (error) {
        yjsLog.error(`Error closing persistence for ${projectKey}`, error);
      }
    }
    await this.closingPersistences.get(projectKey);
    // Writes that failed while the store was closing
    await this.abandonRenewal(projectKey);
  }
}

// Create singleton instance
export const yjsService = new YjsService();

// Sessions revoked elsewhere (userService) close this process's sockets.
onSessionsRevoked((userId) => {
  yjsService.closeUserSockets(userId);
});

/**
 * `persistence.getYDoc`, but throwing on a LevelDB error. y-leveldb logs the
 * error and resolves null, which callers would otherwise read as an empty
 * document.
 */
async function readPersisted(persistence: LeveldbPersistence, docName: string): Promise<Y.Doc> {
  const doc = (await persistence.getYDoc(docName)) as Y.Doc | null;
  if (!doc) throw new Error(`LevelDB read failed for ${docName}`);
  return doc;
}

/** `persistence.storeUpdate`, but throwing on a LevelDB error (see above). */
async function writePersisted(
  persistence: LeveldbPersistence,
  docName: string,
  update: Uint8Array
): Promise<void> {
  const clock = (await persistence.storeUpdate(docName, update)) as number | null;
  if (clock === null || clock === undefined) {
    throw new Error(`LevelDB write failed for ${docName}`);
  }
}

/** `persistence.flushDocument`, but throwing on a LevelDB error (see above). */
async function compactPersisted(persistence: LeveldbPersistence, docName: string): Promise<void> {
  const failed = (await persistence.flushDocument(docName)) as unknown;
  if (failed === null) throw new Error(`LevelDB compaction failed for ${docName}`);
}
