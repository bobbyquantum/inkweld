import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as Y from 'yjs';
import { Level } from 'level';
// @ts-expect-error - y-leveldb has types but package.json exports aren't properly configured
import { LeveldbPersistence, getLevelUpdatesKeys, keyEncoding } from 'y-leveldb';

import { config } from '../config/env';
import { fileStorageService } from './file-storage.service';
import { DEFAULT_IDLE_CLEANUP_MS, LEVELDB_COMPACT_THRESHOLD, YjsService } from './yjs.service';
import { WS_CLOSE_ACCESS_CHANGED, WS_CLOSE_FORBIDDEN } from '../utils/ws-close-codes';

// Mirror of y-leveldb's internal valueEncoding (not exported by the package):
// values pass through untouched as Buffers.
const yValueEncoding = {
  buffer: true,
  type: 'y-value',
  encode: (data: Uint8Array): Uint8Array => data,
  decode: (data: Uint8Array): Uint8Array => data,
};

// The singleton FileStorageService captures config.dataPath at construction,
// so retargeting config alone is not enough — patch the captured basePath too.
let tempRoot = '';
const originalDataPath = config.dataPath;

const USERNAME = 'quotatest';
const SLUG = 'proj';
const PROJECT_KEY = `${USERNAME}:${SLUG}`;

/** Typed view of the internals we need to drive/assert in these tests. */
interface ServiceInternals {
  persistences: Map<
    string,
    {
      getYDoc(docName: string): Promise<Y.Doc>;
      storeUpdate(docName: string, update: Uint8Array): Promise<unknown>;
      flushDocument(docName: string): Promise<void>;
      _transact<T>(f: (db: unknown) => Promise<T>): Promise<T>;
      destroy(): Promise<void>;
    }
  >;
  pendingSinceCompact: Map<string, number>;
}

function internalsOf(service: YjsService): ServiceInternals {
  return service as unknown as ServiceInternals;
}

/**
 * Settlement tracking wrapped around the real persistence so tests can await
 * the service's fire-and-forget write/compaction queues deterministically.
 */
interface FlushProbe {
  wrapped: ServiceInternals['persistences'] extends Map<string, infer P> ? P : never;
  inFlightStores(): number;
  inFlightFlushes(): number;
  /** Flush invocations started (counted on entry, failures included). */
  attemptedFlushes(): number;
  /** Flush invocations that have settled (success or failure). */
  settledFlushes(): number;
}

function installFlushProbe(
  service: YjsService,
  projectKey: string,
  opts?: { failFlushes?: () => boolean }
): FlushProbe {
  const internals = internalsOf(service);
  const real = internals.persistences.get(projectKey);
  if (!real) throw new Error(`No persistence installed for ${projectKey}`);
  const state = { stores: 0, inFlight: 0, attempts: 0, settled: 0 };
  const wrapped = {
    getYDoc: (docName: string) => real.getYDoc(docName),
    // Forwarded so revision reads through the probe hit the real LevelDB.
    _transact: <T>(f: (db: unknown) => Promise<T>) => real._transact(f),
    storeUpdate: async (docName: string, update: Uint8Array) => {
      state.stores++;
      try {
        return await real.storeUpdate(docName, update);
      } finally {
        state.stores--;
      }
    },
    flushDocument: async (docName: string) => {
      state.attempts++;
      state.inFlight++;
      try {
        if (opts?.failFlushes?.()) throw new Error('simulated flush failure');
        return await real.flushDocument(docName);
      } finally {
        state.inFlight--;
        state.settled++;
      }
    },
    destroy: () => real.destroy(),
  };
  internals.persistences.set(projectKey, wrapped);
  return {
    wrapped,
    inFlightStores: () => state.stores,
    inFlightFlushes: () => state.inFlight,
    attemptedFlushes: () => state.attempts,
    settledFlushes: () => state.settled,
  };
}

const dbPath = () => path.join(tempRoot, USERNAME, SLUG, '.yjs');

/** Count the incremental update rows persisted for a document. */
async function countUpdateRows(documentId: string): Promise<number> {
  // Requires the service to have released its LevelDB lock (call cleanup first).
  const db = new Level(dbPath(), { valueEncoding: yValueEncoding, keyEncoding });
  try {
    const keys = await getLevelUpdatesKeys(db, documentId);
    return keys.length;
  } finally {
    await db.close();
  }
}

/**
 * Wait until every storeUpdate issued so far has settled and any flushed
 * compaction attempts have finished — i.e. the queues behind the service's
 * fire-and-forget persist path have fully drained.
 */
async function awaitWriteSettled(probe: FlushProbe, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (probe.inFlightStores() === 0 && probe.inFlightFlushes() === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Timed out waiting for persistence writes to settle');
}

/** Apply N locally-generated updates through the live persistence path. */
async function applyUpdates(
  service: YjsService,
  documentId: string,
  count: number
): Promise<{ sharedDoc: { doc: Y.Doc }; initialState: string }> {
  const sharedDoc = await service.getDocument(documentId);
  sharedDoc.doc.getArray('elements').insert(0, [{ id: 'seed', name: 'Seed', type: 'ITEM' }]);
  const initialState = JSON.stringify(sharedDoc.doc.getArray('elements').toJSON());
  for (let i = 0; i < count; i++) {
    sharedDoc.doc.getMap('scratch').set(`key-${i}`, i);
  }
  return { sharedDoc, initialState };
}

/** `config` is typed read-only; these specs point its data path at a temp dir. */
const mutableConfig = config as { dataPath: string };

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(tmpdir(), 'inkweld-yjs-compaction-'));
  mutableConfig.dataPath = tempRoot;
  (fileStorageService as unknown as { basePath: string }).basePath = tempRoot;
});

afterEach(async () => {
  mutableConfig.dataPath = originalDataPath;
  (fileStorageService as unknown as { basePath: string }).basePath = originalDataPath;
  await fs.rm(tempRoot, { recursive: true, force: true });
});

describe('YjsService.getDocument concurrency', () => {
  it('shares one shared doc between concurrent callers for the same documentId', async () => {
    const service = new YjsService();
    const documentId = `${USERNAME}:${SLUG}:elements/`;

    // Both calls start before either load has published to `docs`, which is
    // exactly the two-tabs / reconnect-storm window that used to produce two
    // divergent Y.Docs on the same LevelDB directory.
    const [first, second, third] = await Promise.all([
      service.getDocument(documentId),
      service.getDocument(documentId),
      service.getDocument(documentId),
    ]);

    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(second.doc).toBe(first.doc);
    // A later, sequential call still resolves to the same instance.
    expect(await service.getDocument(documentId)).toBe(first);

    const internals = service as unknown as { pendingLoads: Map<string, unknown> };
    expect(internals.pendingLoads.size).toBe(0);

    await service.cleanup();
  }, 20000);

  it('keeps distinct documentIds independent', async () => {
    const service = new YjsService();
    const [a, b] = await Promise.all([
      service.getDocument(`${USERNAME}:${SLUG}:elements/`),
      service.getDocument(`${USERNAME}:${SLUG}:doc-1`),
    ]);

    expect(a).not.toBe(b);
    expect(a.doc).not.toBe(b.doc);

    await service.cleanup();
  }, 20000);

  it('drops a failed load so a later call can retry', async () => {
    const service = new YjsService();
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    const internals = service as unknown as {
      setupPersistence: (documentId: string, ydoc: Y.Doc) => Promise<void>;
      pendingLoads: Map<string, unknown>;
      docs: Map<string, unknown>;
    };
    const realSetup = internals.setupPersistence.bind(service);
    let failNext = true;
    internals.setupPersistence = async (id: string, ydoc: Y.Doc) => {
      if (failNext) {
        failNext = false;
        throw new Error('simulated LevelDB open failure');
      }
      return realSetup(id, ydoc);
    };

    // Two concurrent callers both see the single failure…
    const results = await Promise.allSettled([
      service.getDocument(documentId),
      service.getDocument(documentId),
    ]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(internals.pendingLoads.size).toBe(0);
    expect(internals.docs.has(documentId)).toBe(false);

    // …and the next call retries successfully instead of returning the
    // cached rejection.
    const doc = await service.getDocument(documentId);
    expect(doc.name).toBe(documentId);

    await service.cleanup();
  }, 20000);
});

describe('YjsService idle cleanup', () => {
  const IDLE_MS = 60;
  const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const fakeWs = () => ({ send: () => {}, close: () => {} });

  function internals(service: YjsService) {
    return service as unknown as {
      docs: Map<string, unknown>;
      persistences: Map<string, unknown>;
      idleTimers: Map<string, unknown>;
    };
  }

  it('defaults to a one-minute grace period', () => {
    expect(DEFAULT_IDLE_CLEANUP_MS).toBe(60_000);
  });

  it('evicts a headless document (no sockets) after the idle period', async () => {
    const service = new YjsService(IDLE_MS);
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    await service.getDocument(documentId);
    expect(internals(service).docs.has(documentId)).toBe(true);

    await settle(IDLE_MS * 3);

    expect(internals(service).docs.has(documentId)).toBe(false);
    expect(internals(service).persistences.has(PROJECT_KEY)).toBe(false);
    await service.cleanup();
  });

  it('keeps a headless document alive while it is still being used', async () => {
    const service = new YjsService(IDLE_MS);
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    const first = await service.getDocument(documentId);
    await settle(IDLE_MS / 2);
    const second = await service.getDocument(documentId); // re-arms the timer
    expect(second).toBe(first);
    await settle(IDLE_MS / 2 + 10);
    expect(internals(service).docs.get(documentId)).toBe(first);
    await service.cleanup();
  });

  it('does not evict a document that has a socket attached', async () => {
    const service = new YjsService(IDLE_MS);
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    const doc = await service.handleConnection(fakeWs(), documentId);
    expect(internals(service).idleTimers.has(documentId)).toBe(false);

    await settle(IDLE_MS * 3);

    expect(internals(service).docs.get(documentId)).toBe(doc);
    await service.cleanup();
  });

  it('evicts after the last socket disconnects and a reconnect cancels it', async () => {
    const service = new YjsService(IDLE_MS);
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    const ws1 = fakeWs();
    const doc = await service.handleConnection(ws1, documentId);
    service.handleDisconnect(ws1, doc);
    expect(internals(service).idleTimers.has(documentId)).toBe(true);

    // Reconnect within the window: same object survives, timer is gone.
    const reconnected = await service.handleConnection(fakeWs(), documentId);
    expect(reconnected).toBe(doc);
    expect(internals(service).idleTimers.has(documentId)).toBe(false);
    await settle(IDLE_MS * 3);
    expect(internals(service).docs.get(documentId)).toBe(doc);

    await service.cleanup();
  });

  it('a stale timer never destroys a live replacement created under the same name', async () => {
    const service = new YjsService(IDLE_MS);
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    const ws = fakeWs();
    const oldDoc = await service.handleConnection(ws, documentId);
    service.handleDisconnect(ws, oldDoc); // arms the timer for oldDoc

    // A rename tears the old doc down without waiting for the timer…
    await service.renameProject(USERNAME, SLUG, 'renamed');
    expect(internals(service).docs.has(documentId)).toBe(false);

    // …and a client re-opens the same name (e.g. via the slug alias).
    const newDoc = await service.handleConnection(fakeWs(), documentId);
    expect(newDoc).not.toBe(oldDoc);
    newDoc.doc.getArray('elements').insert(0, [{ id: 'live' }]);

    await settle(IDLE_MS * 3);

    // The live doc and its persistence are intact.
    expect(internals(service).docs.get(documentId)).toBe(newDoc);
    expect(newDoc.doc.getArray('elements').length).toBe(1);
    expect(internals(service).persistences.has(PROJECT_KEY)).toBe(true);
    await service.cleanup();
  });
});

describe('YjsService.revokeUserAccess', () => {
  function socket() {
    const calls = { sent: [] as unknown[], closes: [] as Array<[number?, string?]> };
    return {
      calls,
      ws: {
        send: (m: unknown) => calls.sent.push(m),
        close: (code?: number, reason?: string) => calls.closes.push([code, reason]),
      },
    };
  }

  it("closes only the named user's sockets across the project's documents", async () => {
    const service = new YjsService();
    const elements = `${USERNAME}:${SLUG}:elements/`;
    const doc1 = `${USERNAME}:${SLUG}:doc-1`;
    const otherProject = `${USERNAME}:other:elements/`;

    const bobA = socket();
    const bobB = socket();
    const alice = socket();
    const bobElsewhere = socket();
    await service.handleConnection(bobA.ws, elements);
    await service.handleConnection(bobB.ws, doc1);
    await service.handleConnection(alice.ws, doc1);
    await service.handleConnection(bobElsewhere.ws, otherProject);
    service.registerUserConnection(bobA.ws, elements, 'bob');
    service.registerUserConnection(bobB.ws, doc1, 'bob');
    service.registerUserConnection(alice.ws, doc1, 'alice');
    service.registerUserConnection(bobElsewhere.ws, otherProject, 'bob');

    const closed = service.revokeUserAccess(USERNAME, SLUG, 'bob', 'removed');

    expect(closed).toBe(2);
    expect(bobA.calls.closes).toEqual([[WS_CLOSE_FORBIDDEN, 'Access revoked']]);
    expect(bobA.calls.sent).toContain('access-denied:forbidden');
    expect(bobB.calls.closes).toEqual([[WS_CLOSE_FORBIDDEN, 'Access revoked']]);
    expect(alice.calls.closes).toEqual([]);
    expect(bobElsewhere.calls.closes).toEqual([]);
    await service.cleanup();
  });

  it('uses the transient access-changed code for a role change', async () => {
    const service = new YjsService();
    const elements = `${USERNAME}:${SLUG}:elements/`;
    const bob = socket();
    await service.handleConnection(bob.ws, elements);
    service.registerUserConnection(bob.ws, elements, 'bob');

    expect(service.revokeUserAccess(USERNAME, SLUG, 'bob', 'changed')).toBe(1);
    expect(bob.calls.closes).toEqual([[WS_CLOSE_ACCESS_CHANGED, 'Access changed']]);
    // No denial text: the client should simply reconnect.
    expect(bob.calls.sent.filter((m) => typeof m === 'string')).toEqual([]);
    await service.cleanup();
  });

  it('returns 0 when the user has no sockets on the project', async () => {
    const service = new YjsService();
    expect(service.revokeUserAccess(USERNAME, SLUG, 'nobody', 'removed')).toBe(0);
    await service.cleanup();
  });
});

describe('YjsService.closeUserSockets', () => {
  function socket() {
    const closes: Array<[number?, string?]> = [];
    return {
      closes,
      ws: {
        send: () => {},
        close: (code?: number, reason?: string) => closes.push([code, reason]),
      },
    };
  }

  it("closes the user's sockets on every project and leaves other users alone", async () => {
    const service = new YjsService();
    const here = `${USERNAME}:${SLUG}:elements/`;
    const elsewhere = `someone:else:doc-1`;
    const bobHere = socket();
    const bobElsewhere = socket();
    const alice = socket();
    await service.handleConnection(bobHere.ws, here);
    await service.handleConnection(bobElsewhere.ws, elsewhere);
    await service.handleConnection(alice.ws, here);
    service.registerUserConnection(bobHere.ws, here, 'bob');
    service.registerUserConnection(bobElsewhere.ws, elsewhere, 'bob');
    service.registerUserConnection(alice.ws, here, 'alice');

    expect(service.closeUserSockets('bob')).toBe(2);
    // Transient code: the client reconnects, and that auth check refuses it.
    expect(bobHere.closes).toEqual([[WS_CLOSE_ACCESS_CHANGED, 'Access changed']]);
    expect(bobElsewhere.closes).toEqual([[WS_CLOSE_ACCESS_CHANGED, 'Access changed']]);
    expect(alice.closes).toEqual([]);
    await service.cleanup();
  });
});

describe('YjsService persist failure tracking', () => {
  const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

  /** Replace the project's persistence with one whose storeUpdate can be made to fail. */
  function installFailingStore(service: YjsService, projectKey: string) {
    const internals = internalsOf(service);
    const real = internals.persistences.get(projectKey);
    if (!real) throw new Error(`No persistence installed for ${projectKey}`);
    const state = { failing: false, calls: 0 };
    internals.persistences.set(projectKey, {
      getYDoc: (name: string) => real.getYDoc(name),
      storeUpdate: async (name: string, update: Uint8Array) => {
        state.calls++;
        if (state.failing) throw new Error('simulated LevelDB write failure');
        return real.storeUpdate(name, update);
      },
      flushDocument: (name: string) => real.flushDocument(name),
      _transact: (f) => real._transact(f),
      destroy: () => real.destroy(),
    });
    return state;
  }

  function failures(service: YjsService): Map<string, number> {
    return (service as unknown as { persistFailures: Map<string, number> }).persistFailures;
  }

  it('counts consecutive write failures per document and clears on recovery', async () => {
    const service = new YjsService();
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    const shared = await service.getDocument(documentId);
    const store = installFailingStore(service, PROJECT_KEY);

    store.failing = true;
    for (let i = 0; i < 3; i++) shared.doc.getMap('scratch').set(`k${i}`, i);
    await settle(50);
    expect(failures(service).get(documentId)).toBe(3);

    // Another document in the same project is tracked independently.
    const other = await service.getDocument(`${USERNAME}:${SLUG}:doc-1`);
    other.doc.getMap('scratch').set('k', 1);
    await settle(50);
    expect(failures(service).get(`${USERNAME}:${SLUG}:doc-1`)).toBe(1);
    expect(failures(service).get(documentId)).toBe(3);

    // The next successful write clears only the recovered document.
    store.failing = false;
    shared.doc.getMap('scratch').set('recovered', true);
    await settle(50);
    expect(failures(service).has(documentId)).toBe(false);
    expect(failures(service).get(`${USERNAME}:${SLUG}:doc-1`)).toBe(1);

    await service.cleanup();
  }, 20000);

  it('calls documents unsaved after a failed write until the store is opened again', async () => {
    const service = new YjsService();
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    const shared = await service.getDocument(documentId);
    const other = await service.getDocument(`${USERNAME}:${SLUG}:doc-1`);
    const elsewhere = await service.getDocument(`${USERNAME}:other:elements/`);
    const store = installFailingStore(service, PROJECT_KEY);
    expect(await service.getUnsavedDocuments(USERNAME, SLUG)).toEqual([]);

    store.failing = true;
    shared.doc.getMap('scratch').set('k', 1);
    elsewhere.doc.getMap('scratch').set('k', 1);
    const unsaved = [`${USERNAME}:${SLUG}:elements`, `${USERNAME}:${SLUG}:doc-1`];
    expect(await service.getUnsavedDocuments(USERNAME, SLUG)).toEqual(unsaved);
    expect(await service.getUnsavedDocuments(USERNAME, 'other')).toEqual([]);

    // The store can still lose what it takes now.
    store.failing = false;
    other.doc.getMap('scratch').set('k', 1);
    expect(await service.getUnsavedDocuments(USERNAME, SLUG)).toEqual(unsaved);

    await service.cleanup();
    await service.getDocument(documentId);
    expect(await service.getUnsavedDocuments(USERNAME, SLUG)).toEqual([]);
    await service.cleanup();
  }, 20000);

  it('keeps broadcasting to peers while persistence is failing', async () => {
    const service = new YjsService();
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    const received: unknown[] = [];
    const peer = { send: (m: unknown) => received.push(m), close: () => {} };
    const shared = await service.handleConnection(peer, documentId);
    const store = installFailingStore(service, PROJECT_KEY);
    const before = received.length;

    store.failing = true;
    shared.doc.getMap('scratch').set('live', 1);
    await settle(50);

    // Persistence failed but the peer still got the update frame.
    expect(failures(service).get(documentId)).toBe(1);
    expect(received.length).toBeGreaterThan(before);
    await service.cleanup();
  }, 20000);

  it('drops failure state when the project is torn down', async () => {
    const service = new YjsService();
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    const shared = await service.getDocument(documentId);
    const store = installFailingStore(service, PROJECT_KEY);
    store.failing = true;
    shared.doc.getMap('scratch').set('k', 1);
    await settle(50);
    expect(failures(service).size).toBe(1);

    await service.renameProject(USERNAME, SLUG, 'renamed');
    expect(failures(service).size).toBe(0);
    await service.cleanup();
  });
});

describe('YjsService.destroyProject', () => {
  it('closes sockets, drops the docs and releases the persistence handle', async () => {
    const service = new YjsService();
    const elementsId = `${USERNAME}:${SLUG}:elements/`;
    const otherProjectId = `${USERNAME}:other:elements/`;
    const shared = await service.getDocument(elementsId);
    await service.getDocument(`${USERNAME}:${SLUG}:doc-1`);
    const untouched = await service.getDocument(otherProjectId);

    const closes: Array<[number, string]> = [];
    const fakeWs = { close: (code: number, reason: string) => closes.push([code, reason]) };
    (shared as unknown as { conns: Map<unknown, Set<number>> }).conns.set(fakeWs, new Set());

    await service.destroyProject(USERNAME, SLUG);

    const internals = internalsOf(service) as unknown as {
      docs: Map<string, unknown>;
      persistences: Map<string, unknown>;
    };
    expect(closes).toEqual([[1000, 'Project deleted']]);
    expect(internals.docs.has(elementsId)).toBe(false);
    expect(internals.docs.has(`${USERNAME}:${SLUG}:doc-1`)).toBe(false);
    expect(internals.persistences.has(PROJECT_KEY)).toBe(false);
    // Another project on the same service is left alone.
    expect(internals.docs.get(otherProjectId)).toBe(untouched);
    expect(internals.persistences.has(`${USERNAME}:other`)).toBe(true);

    await service.cleanup();
  }, 20000);

  it('still forgets the project when closing the store fails', async () => {
    const service = new YjsService();
    await service.getDocument(`${USERNAME}:${SLUG}:elements/`);
    const internals = internalsOf(service);
    const real = internals.persistences.get(PROJECT_KEY);
    if (!real) throw new Error('persistence not installed');
    internals.persistences.set(PROJECT_KEY, {
      ...real,
      getYDoc: (name) => real.getYDoc(name),
      storeUpdate: (name, update) => real.storeUpdate(name, update),
      flushDocument: (name) => real.flushDocument(name),
      destroy: async () => {
        throw new Error('simulated close failure');
      },
    });

    await expect(service.destroyProject(USERNAME, SLUG)).resolves.toBeUndefined();
    expect(internals.persistences.has(PROJECT_KEY)).toBe(false);

    // Release the real handle so the temp directory can be removed.
    await real.destroy();
  }, 20000);
});

describe('YjsService.renameProjectDocuments', () => {
  type Store = {
    storeUpdate(name: string, update: Uint8Array): Promise<unknown>;
    getYDoc(name: string): Promise<Y.Doc>;
    getAllDocNames(): Promise<string[]>;
    clearDocument(name: string): Promise<void>;
    destroy(): Promise<void>;
  };
  const openStore = (): Store => new LeveldbPersistence(dbPath()) as Store;

  /** Write one document per name, each holding its name as text. */
  async function seed(names: string[]): Promise<void> {
    const store = openStore();
    await Promise.all(
      names.map((name) => {
        const doc = new Y.Doc();
        doc.getText('t').insert(0, name);
        return store.storeUpdate(name, Y.encodeStateAsUpdate(doc));
      })
    );
    await store.destroy();
  }

  /** Every stored document name with its text. */
  async function contents(): Promise<Record<string, string>> {
    const store = openStore();
    try {
      const names = await store.getAllDocNames();
      const docs = await Promise.all(names.map((name) => store.getYDoc(name)));
      return Object.fromEntries(names.map((name, i) => [name, docs[i].getText('t').toString()]));
    } finally {
      await store.destroy();
    }
  }

  it("renames the project's documents, trailing-slash ones included, and nothing else", async () => {
    await seed([`${USERNAME}:${SLUG}:elements/`, `${USERNAME}:${SLUG}:doc-1`, 'other:proj2:x']);
    const service = new YjsService();

    await service.renameProjectDocuments({
      username: USERNAME,
      directorySlug: SLUG,
      fromSlug: SLUG,
      toSlug: 'renamed',
    });

    expect(await contents()).toEqual({
      [`${USERNAME}:renamed:doc-1`]: `${USERNAME}:${SLUG}:doc-1`,
      [`${USERNAME}:renamed:elements/`]: `${USERNAME}:${SLUG}:elements/`,
      'other:proj2:x': 'other:proj2:x',
    });
    expect(internalsOf(service).persistences.has(PROJECT_KEY)).toBe(false);
  });

  it('moves documents back and rethrows when one fails part-way', async () => {
    const names = [`${USERNAME}:${SLUG}:doc-1`, `${USERNAME}:${SLUG}:elements/`];
    await seed(names);
    const service = new YjsService();
    // Open the project's store (the rename reuses it), then make clearing
    // the second name fail.
    const real = await (
      service as unknown as {
        getPersistenceForProject(u: string, s: string): Promise<Store>;
      }
    ).getPersistenceForProject(USERNAME, SLUG);
    const clear = real.clearDocument.bind(real);
    real.clearDocument = async (name: string) => {
      if (name === names[1]) throw new Error('disk full');
      return clear(name);
    };

    await expect(
      service.renameProjectDocuments({
        username: USERNAME,
        directorySlug: SLUG,
        fromSlug: SLUG,
        toSlug: 'renamed',
      })
    ).rejects.toThrow('disk full');

    expect(await contents()).toEqual({ [names[0]]: names[0], [names[1]]: names[1] });
  });
});

describe('LEVELDB_COMPACT_THRESHOLD', () => {
  it('matches the Durable Object compaction cadence', () => {
    expect(LEVELDB_COMPACT_THRESHOLD).toBe(50);
  });
});

describe('YjsService live-path LevelDB compaction', () => {
  it('collapses incremental rows into a single merged row at the threshold', async () => {
    const service = new YjsService();
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    await service.getDocument(documentId); // creates the project persistence
    const probe = installFlushProbe(service, PROJECT_KEY);

    await applyUpdates(service, documentId, LEVELDB_COMPACT_THRESHOLD + 5);
    await awaitWriteSettled(probe);
    expect(probe.settledFlushes()).toBeGreaterThanOrEqual(1);

    await service.cleanup();
    const rows = await countUpdateRows(documentId);
    // One merged update row (the snapshot-equivalent written by flushDocument).
    expect(rows).toBe(1);
    // Counter bookkeeping is torn down with the doc.
    expect(internalsOf(service).pendingSinceCompact.size).toBe(0);
  }, 20000);

  it('preserves document state across compaction and reload', async () => {
    const service = new YjsService();
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    await service.getDocument(documentId);
    const probe = installFlushProbe(service, PROJECT_KEY);

    const { sharedDoc, initialState } = await applyUpdates(
      service,
      documentId,
      LEVELDB_COMPACT_THRESHOLD + 3
    );
    const stateVectorBefore = Array.from(Y.encodeStateVector(sharedDoc.doc));

    await awaitWriteSettled(probe);
    expect(probe.settledFlushes()).toBeGreaterThanOrEqual(1);
    await service.cleanup();

    const reloaded = new YjsService();
    const restored = await reloaded.getDocument(documentId);
    const restoredState = JSON.stringify(restored.doc.getArray('elements').toJSON());

    // CRDT replay of the merged row reproduces identical content and clocks.
    expect(restoredState).toBe(initialState);
    expect(Array.from(Y.encodeStateVector(restored.doc))).toEqual(stateVectorBefore);

    await reloaded.cleanup();
  }, 20000);

  it('leaves individual update rows in place below the threshold', async () => {
    const service = new YjsService();
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    await service.getDocument(documentId);
    const probe = installFlushProbe(service, PROJECT_KEY);

    // Total transactions = seed insert + `count` map writes; keep them
    // strictly below the compaction threshold.
    const totalTransactions = LEVELDB_COMPACT_THRESHOLD - 1;
    await applyUpdates(service, documentId, totalTransactions - 1);
    await awaitWriteSettled(probe);
    expect(probe.settledFlushes()).toBe(0);

    await service.cleanup();
    expect(await countUpdateRows(documentId)).toBe(totalTransactions);
    expect(internalsOf(service).pendingSinceCompact.size).toBe(0);
  }, 20000);

  it('defers compaction to the next batch after a failed flush and never blocks persistence', async () => {
    const service = new YjsService();
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    await service.getDocument(documentId);
    let failFlushes = true;
    const probe = installFlushProbe(service, PROJECT_KEY, { failFlushes: () => failFlushes });

    // Cross the threshold while flushes are failing — persistence itself must
    // keep succeeding (never blocks the write path).
    await applyUpdates(service, documentId, LEVELDB_COMPACT_THRESHOLD);
    await awaitWriteSettled(probe);
    // Optimistic reset: exactly ONE attempt per threshold crossing, even
    // though every update past the crossing still fires storeUpdates.
    expect(probe.attemptedFlushes()).toBe(1);

    // Stop failing; the next batch converges to one row.
    failFlushes = false;
    await applyUpdates(service, documentId, LEVELDB_COMPACT_THRESHOLD);
    await awaitWriteSettled(probe);

    await service.cleanup();
    expect(await countUpdateRows(documentId)).toBe(1);
    expect(internalsOf(service).pendingSinceCompact.size).toBe(0);
  }, 30000);

  it('queues at most one flush per threshold crossing during a long burst', async () => {
    const service = new YjsService();
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    await service.getDocument(documentId);
    const probe = installFlushProbe(service, PROJECT_KEY);

    // 150 updates = 3 threshold crossings; the counter must reset optimistically
    // so the burst does not queue a redundant flush on every subsequent update.
    const bursts = 3;
    await applyUpdates(service, documentId, LEVELDB_COMPACT_THRESHOLD * bursts);
    await awaitWriteSettled(probe);

    expect(probe.attemptedFlushes()).toBe(bursts);

    await service.cleanup();
    expect(await countUpdateRows(documentId)).toBeLessThanOrEqual(bursts);
    expect(internalsOf(service).pendingSinceCompact.size).toBe(0);
  }, 30000);
});

describe('YjsService.getDocumentRevisions', () => {
  it('returns null for documents that were never persisted', async () => {
    const service = new YjsService();
    const entries = await service.getDocumentRevisions(USERNAME, SLUG, [
      `${USERNAME}:${SLUG}:missing`,
    ]);
    expect(entries).toEqual([{ documentId: `${USERNAME}:${SLUG}:missing`, revision: null }]);
    await service.cleanup();
  });

  it('returns a monotonic clock token per document', async () => {
    const service = new YjsService();
    const documentId = `${USERNAME}:${SLUG}:doc-1`;
    await applyUpdates(service, documentId, 3);

    const first = await service.getDocumentRevisions(USERNAME, SLUG, [documentId]);
    expect(first[0].revision).not.toBeNull();
    expect(first[0].unknown).toBeUndefined();

    await applyUpdates(service, documentId, 1);
    const second = await service.getDocumentRevisions(USERNAME, SLUG, [documentId]);

    // The token must strictly advance with new local updates.
    expect(Number(second[0].revision)).toBeGreaterThan(Number(first[0].revision));
    await service.cleanup();
  }, 20000);

  it('keeps the token stable across compaction', async () => {
    const service = new YjsService();
    const documentId = `${USERNAME}:${SLUG}:elements/`;
    await service.getDocument(documentId);
    const probe = installFlushProbe(service, PROJECT_KEY);

    await applyUpdates(service, documentId, LEVELDB_COMPACT_THRESHOLD);
    await awaitWriteSettled(probe);
    // A compaction has merged the history into one row at the clock key.
    expect(probe.attemptedFlushes()).toBeGreaterThanOrEqual(1);

    const before = await service.getDocumentRevisions(USERNAME, SLUG, [documentId]);
    const after = await service.getDocumentRevisions(USERNAME, SLUG, [documentId]);

    // Reading the revision must not itself move the token.
    expect(before[0].revision).not.toBeNull();
    expect(before[0].unknown).toBeUndefined();
    expect(after[0].unknown).toBeUndefined();
    expect(after[0].revision).toBe(before[0].revision);
    await service.cleanup();
  }, 30000);

  it('reports distinct revisions for independent documents', async () => {
    const service = new YjsService();
    const a = `${USERNAME}:${SLUG}:doc-a`;
    const b = `${USERNAME}:${SLUG}:doc-b`;
    await applyUpdates(service, a, 2);
    await applyUpdates(service, a, 2);
    await applyUpdates(service, b, 1);

    const entries = await service.getDocumentRevisions(USERNAME, SLUG, [a, b]);
    const byId = new Map(entries.map((e) => [e.documentId, e.revision]));

    expect(byId.get(a)).not.toBeNull();
    expect(byId.get(b)).not.toBeNull();
    expect(Number(byId.get(a))).toBeGreaterThan(Number(byId.get(b)));
    await service.cleanup();
  }, 20000);
});
