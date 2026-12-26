import { afterAll, afterEach, beforeAll, describe, expect, it, mock, spyOn } from 'bun:test';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as Y from 'yjs';
import { PROTOCOL_VERSION } from '../src/config/protocol';

/**
 * The shared doc routes messages by the socket they came from (the origin
 * passed to `WSSharedDoc.update()` / `notify()`, y-durableobjects 2.x):
 *
 * - the sync step 2 answering a socket's step 1 goes to that socket only.
 *   Before, every socket on the document got a copy, which for a client
 *   opening the document fresh is the whole document;
 * - an update reaches every other socket, and is not echoed to its sender.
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

/** A sync step 1 from a client that has nothing yet. */
function syncStep1Frame(): ArrayBuffer {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, Y_MESSAGE_SYNC);
  syncProtocol.writeSyncStep1(encoder, new Y.Doc());
  return toArrayBuffer(encoding.toUint8Array(encoder));
}

/** The sync sub-type of a binary frame the object sent, or null for others. */
function syncType(message: unknown): number | null {
  if (!(message instanceof Uint8Array)) return null;
  const decoder = decoding.createDecoder(message);
  if (decoding.readVarUint(decoder) !== Y_MESSAGE_SYNC) return null;
  return decoding.readVarUint(decoder);
}

const SYNC_STEP_2 = 1;
const SYNC_UPDATE = 2;

interface DoInstance {
  webSocketMessage(ws: unknown, message: ArrayBuffer | string): Promise<void>;
  documents: Map<string, Promise<Y.Doc>>;
}

let YjsProject: new (state: unknown, env: unknown) => DoInstance;
let projectService: { findByUsernameAndSlug: (...args: unknown[]) => Promise<unknown> };
let userService: { findById: (...args: unknown[]) => Promise<unknown> };

describe('YjsProject DO routes sync messages by the socket they came from', () => {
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

  /** An object with two authenticated sockets on the same document. */
  async function twoSockets() {
    spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
      id: 'project-1',
      userId: 'owner-1',
    });
    const seed = new Y.Doc();
    seed.getArray('elements').push([{ id: 'act-1', name: 'Act 1', type: 'FOLDER', level: 0 }]);
    const entries = new Map<string, unknown>([
      [`doc:${DOC_ID}:snapshot`, Y.encodeStateAsUpdate(seed)],
    ]);
    const a = makeHibernatedSocket();
    const b = makeHibernatedSocket();
    const state = {
      storage: makeStorage(entries),
      getWebSockets: () => [a, b],
      setWebSocketAutoResponse: () => {},
    };
    const doInstance = new YjsProject(state, { DATABASE_KEY: SECRET, DB: {} });
    // Wake the object and attach both sockets to the document.
    await doInstance.webSocketMessage(a, elementUpdateFrame('wake'));
    a.sent.length = 0;
    b.sent.length = 0;
    return { doInstance, a, b };
  }

  it('answers a sync step 1 on the socket that sent it only', async () => {
    const { doInstance, a, b } = await twoSockets();

    await doInstance.webSocketMessage(a, syncStep1Frame());

    expect(a.sent.map(syncType)).toEqual([SYNC_STEP_2]);
    expect(b.sent).toEqual([]);
  });

  it('sends an update to the other sockets and not back to its sender', async () => {
    const { doInstance, a, b } = await twoSockets();

    await doInstance.webSocketMessage(a, elementUpdateFrame('quinara'));

    expect(b.sent.map(syncType)).toEqual([SYNC_UPDATE]);
    expect(a.sent).toEqual([]);
    const doc = await doInstance.documents.get(DOC_ID);
    const ids = (doc?.getArray('elements').toArray() ?? []).map((e) => (e as { id: string }).id);
    expect(ids).toContain('quinara');
  });
});
