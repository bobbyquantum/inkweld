import { afterAll, afterEach, beforeAll, describe, expect, it, mock, spyOn } from 'bun:test';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as Y from 'yjs';
import { PROTOCOL_VERSION } from '../src/config/protocol';

/**
 * The Durable Object writes update rows in batches (yjs-do-write-batch.ts):
 * the first update after a pause at once, the rest merged once a second. The
 * collected updates must reach storage before anything reads the rows or the
 * edits could be lost: an HTTP write before it is answered, a revision read,
 * a closing socket, and a rename's copy.
 *
 * Same cloudflare:workers stub approach as yjs-do-wake-reattach.test.ts.
 */

mock.module('cloudflare:workers', () => ({
  DurableObject: class DurableObjectStub {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));
(globalThis as Record<string, unknown>).WebSocketRequestResponsePair = class {
  constructor(_request: string, _response: string) {}
};

const SECRET = 'test-database-key-long-enough-for-hmac-32';
const DOC_ID = 'alice:proj:elements';
const Y_MESSAGE_SYNC = 0;

async function signJwt(payload: Record<string, unknown>): Promise<string> {
  const encoder = new TextEncoder();
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = btoa(JSON.stringify(payload));
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`${header}.${body}`));
  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(signature)));
  return `${header}.${body}.${sigB64}`;
}

function makeStorage(entries: Map<string, unknown>) {
  return {
    get: (key: string) => Promise.resolve(entries.get(key)),
    list: (opts: { prefix: string; limit?: number; startAfter?: string; reverse?: boolean }) => {
      const keys = [...entries.keys()]
        .filter(
          (k) => k.startsWith(opts.prefix) && (opts.startAfter === undefined || k > opts.startAfter)
        )
        .sort();
      if (opts.reverse) keys.reverse();
      const sliced = opts.limit === undefined ? keys : keys.slice(0, opts.limit);
      return Promise.resolve(new Map(sliced.map((k) => [k, entries.get(k)])));
    },
    put: (key: string, value: unknown) => {
      entries.set(key, value);
      return Promise.resolve();
    },
    delete: (keys: string | string[]) => {
      for (const k of Array.isArray(keys) ? keys : [keys]) entries.delete(k);
      return Promise.resolve();
    },
    deleteAll: () => {
      entries.clear();
      return Promise.resolve();
    },
  };
}

/** A socket Cloudflare kept open while the object hibernated. */
function makeHibernatedSocket() {
  const sent: unknown[] = [];
  const closes: { code?: number; reason?: string }[] = [];
  return {
    sent,
    closes,
    readyState: WebSocket.OPEN,
    send(data: unknown) {
      sent.push(data);
    },
    close(code?: number, reason?: string) {
      closes.push({ code, reason });
    },
    serializeAttachment() {},
    deserializeAttachment() {
      return {
        documentId: DOC_ID,
        authenticated: true,
        protocol: PROTOCOL_VERSION,
        userId: 'owner-1',
        username: 'alice',
        canWrite: true,
      };
    },
  };
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** A sync update frame adding one element, as the app sends on a create. */
function elementUpdateFrame(id: string): ArrayBuffer {
  const source = new Y.Doc();
  source.getArray('elements').push([{ id, name: id, type: 'ITEM', level: 0, order: 0 }]);
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, Y_MESSAGE_SYNC);
  syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(source));
  return toArrayBuffer(encoding.toUint8Array(encoder));
}

interface DoInstance {
  fetch(req: Request): Promise<Response>;
  webSocketMessage(ws: unknown, message: ArrayBuffer | string): Promise<void>;
  webSocketClose(ws: unknown): Promise<void>;
  documents: Map<string, Promise<Y.Doc>>;
}

let YjsProject: new (state: unknown, env: unknown) => DoInstance;
let projectService: { findByUsernameAndSlug: (...args: unknown[]) => Promise<unknown> };
let userService: { findById: (...args: unknown[]) => Promise<unknown> };

/** Rebuild the document from what storage holds, as a fresh load would. */
function storedElementIds(entries: Map<string, unknown>): string[] {
  const doc = new Y.Doc();
  const snapshot = entries.get(`doc:${DOC_ID}:snapshot`);
  if (snapshot) Y.applyUpdate(doc, snapshot as Uint8Array);
  for (const [key, value] of [...entries.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (!key.startsWith(`doc:${DOC_ID}:update:`)) continue;
    const decoder = decoding.createDecoder(value as Uint8Array);
    decoding.readVarUint(decoder);
    syncProtocol.readSyncMessage(decoder, encoding.createEncoder(), doc, null);
  }
  return doc
    .getArray('elements')
    .toArray()
    .map((e) => (e as { id: string }).id);
}

describe('YjsProject DO writes update rows in batches', () => {
  beforeAll(async () => {
    ({ projectService } = await import('../src/services/project.service'));
    ({ userService } = await import('../src/services/user.service'));
    spyOn(userService, 'findById').mockImplementation((_db: unknown, id: unknown) =>
      Promise.resolve({
        id,
        username: String(id),
        enabled: true,
        approved: true,
        sessionsValidFrom: null,
      })
    );
    ({ YjsProject } = (await import('../src/durable-objects/yjs-project.do')) as unknown as {
      YjsProject: typeof YjsProject;
    });
  });

  afterAll(() => {
    (userService.findById as ReturnType<typeof spyOn>).mockRestore?.();
  });

  afterEach(() => {
    (projectService.findByUsernameAndSlug as ReturnType<typeof spyOn>).mockRestore?.();
  });

  /** An object with one socket on the elements doc, already loaded. */
  async function editing() {
    spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
      id: 'project-1',
      userId: 'owner-1',
    });
    const seed = new Y.Doc();
    seed.getArray('elements').push([{ id: 'act-1', name: 'Act 1', type: 'FOLDER', level: 0 }]);
    const entries = new Map<string, unknown>([
      [`doc:${DOC_ID}:snapshot`, Y.encodeStateAsUpdate(seed)],
    ]);
    const storage = makeStorage(entries);
    const updatePuts: string[] = [];
    const put = storage.put;
    storage.put = (key: string, value: unknown) => {
      if (key.includes(':update:')) updatePuts.push(key);
      return put(key, value);
    };
    const ws = makeHibernatedSocket();
    const state = {
      storage,
      getWebSockets: () => [ws],
      setWebSocketAutoResponse: () => {},
    };
    const doInstance = new YjsProject(state, { DATABASE_KEY: SECRET, DB: {} });
    // The first edit is written at once (and, on a document that loaded with
    // no update rows, compacted straight into the snapshot).
    await doInstance.webSocketMessage(ws, elementUpdateFrame('first'));
    await Bun.sleep(0);
    updatePuts.length = 0;
    return { doInstance, ws, entries, updatePuts };
  }

  async function authed(path: string, init: RequestInit = {}): Promise<Request> {
    const token = await signJwt({
      userId: 'owner-1',
      username: 'alice',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    return new Request(`https://yjs-do${path}?documentId=${encodeURIComponent(DOC_ID)}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
  }

  it('collects a burst of updates instead of writing a row for each', async () => {
    const { doInstance, ws, updatePuts } = await editing();

    for (let i = 0; i < 10; i++) {
      await doInstance.webSocketMessage(ws, elementUpdateFrame(`burst-${i}`));
    }
    await Bun.sleep(0);

    expect(updatePuts).toEqual([]);
  });

  it('writes the collected updates when the window ends, as one row', async () => {
    const { doInstance, ws, entries, updatePuts } = await editing();

    for (let i = 0; i < 10; i++) {
      await doInstance.webSocketMessage(ws, elementUpdateFrame(`burst-${i}`));
    }
    await Bun.sleep(1100);

    expect(updatePuts).toHaveLength(1);
    expect(storedElementIds(entries)).toContain('burst-9');
  });

  it('writes them before answering a revision read', async () => {
    const { doInstance, ws, entries, updatePuts } = await editing();
    await doInstance.webSocketMessage(ws, elementUpdateFrame('pending'));

    const res = await doInstance.fetch(await authed('/api/revisions'));

    expect(res.status).toBe(200);
    expect(updatePuts).toHaveLength(1);
    expect(storedElementIds(entries)).toContain('pending');
  });

  it('writes an HTTP edit before answering it', async () => {
    const { doInstance, ws, entries, updatePuts } = await editing();
    await doInstance.webSocketMessage(ws, elementUpdateFrame('pending'));

    const edit = new Y.Doc();
    edit.getArray('elements').push([{ id: 'from-mcp', name: 'From MCP', type: 'ITEM', level: 0 }]);
    const yUpdate = btoa(String.fromCodePoint(...Y.encodeStateAsUpdate(edit)));

    const res = await doInstance.fetch(
      await authed('/api/document', { method: 'POST', body: JSON.stringify({ yUpdate }) })
    );

    expect(res.status).toBe(200);
    expect(updatePuts.length).toBeGreaterThan(0);
    expect(storedElementIds(entries)).toEqual(expect.arrayContaining(['pending', 'from-mcp']));
  });

  it('writes them when a socket on the document closes', async () => {
    const { doInstance, ws, entries } = await editing();
    await doInstance.webSocketMessage(ws, elementUpdateFrame('pending'));

    await doInstance.webSocketClose(ws);

    expect(storedElementIds(entries)).toContain('pending');
  });
});
