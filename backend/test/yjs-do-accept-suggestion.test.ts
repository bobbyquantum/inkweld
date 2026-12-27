/**
 * POST /api/accept-suggestion on the real Durable Object: a suggestion of
 * Auto-Review is accepted on the shared document, where every edit that has
 * arrived counts. Same cloudflare:workers stub approach as
 * yjs-do-mirror-canvas.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as Y from 'yjs';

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
const DOCUMENT = 'alice:novel:doc-1/';
const MARK = {
  id: 'sug-1',
  message: 'agreement',
  suggestion: "doesn't",
  original: 'dont',
  category: 'grammar',
  severity: 'suggestion',
};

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
  return `${header}.${body}.${btoa(String.fromCharCode(...new Uint8Array(signature)))}`;
}

function makeStorage(entries: Map<string, unknown>) {
  return {
    get: (key: string) => Promise.resolve(entries.get(key)),
    list: ({ prefix }: { prefix: string }) => {
      const keys = [...entries.keys()].filter((key) => key.startsWith(prefix));
      return Promise.resolve(
        new Map(keys.toSorted((a, b) => a.localeCompare(b)).map((key) => [key, entries.get(key)]))
      );
    },
    put: (key: string, value: unknown) => {
      entries.set(key, value);
      return Promise.resolve();
    },
    delete: () => Promise.resolve(),
    setAlarm: () => Promise.resolve(),
    getAlarm: () => Promise.resolve(null),
  };
}

const textOf = (doc: Y.Doc) =>
  (doc.getXmlFragment('prosemirror').get(0) as Y.XmlElement).get(0) as Y.XmlText;

describe('YjsProject DO accept-suggestion', () => {
  let YjsProject: new (state: unknown, env: unknown) => { fetch(req: Request): Promise<Response> };
  let spies: ReturnType<typeof spyOn>[];
  let object: InstanceType<typeof YjsProject>;

  async function send(
    path: string,
    { body, userId = 'owner-1' }: { body?: object; userId?: string } = {}
  ): Promise<Response> {
    const token = await signJwt({
      userId,
      username: userId,
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    return object.fetch(
      new Request(`https://yjs-do${path}?documentId=${encodeURIComponent(DOCUMENT)}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      })
    );
  }

  /** What a Worker or a window works on: a copy of the object's document. */
  async function copy(): Promise<Y.Doc> {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, new Uint8Array(await (await send('/api/document-state')).arrayBuffer()));
    return doc;
  }

  const accept = (userId?: string) =>
    send('/api/accept-suggestion', {
      body: { suggestionId: 'sug-1', replacement: "doesn't" },
      userId,
    });

  beforeAll(async () => {
    const { collaborationService } = await import('../src/services/collaboration.service');
    const { projectService } = await import('../src/services/project.service');
    const { userService } = await import('../src/services/user.service');
    spies = [
      spyOn(userService, 'findById').mockImplementation(((_db: unknown, id: string) =>
        Promise.resolve({
          id,
          username: id,
          enabled: true,
          approved: true,
          sessionsValidFrom: null,
        })) as never),
      spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
        id: 'project-1',
        userId: 'owner-1',
      } as never),
      spyOn(collaborationService, 'checkAccess').mockResolvedValue({
        canRead: true,
        canWrite: false,
        isOwner: false,
        role: 'viewer',
      } as never),
    ];
    ({ YjsProject } = (await import('../src/durable-objects/yjs-project.do')) as unknown as {
      YjsProject: typeof YjsProject;
    });
  });

  // One process runs every test file; do not leak the spies into other suites.
  afterAll(() => {
    for (const spy of spies) spy.mockRestore();
  });

  beforeEach(() => {
    const doc = new Y.Doc();
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.insert(0, [new Y.XmlText('He dont know.')]);
    doc.getXmlFragment('prosemirror').insert(0, [paragraph]);
    textOf(doc).format(3, 4, { auto_review: MARK });
    object = new YjsProject(
      {
        storage: makeStorage(
          new Map([['doc:alice:novel:doc-1:snapshot', Y.encodeStateAsUpdate(doc)]])
        ),
        getWebSockets: () => [],
        setWebSocketAutoResponse: () => {},
      },
      { DATABASE_KEY: SECRET, DB: {} }
    );
  });

  it('puts the suggestion in place of the words that were reviewed', async () => {
    const response = await accept();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: 'accepted' });
    expect(textOf(await copy()).toDelta()).toEqual([{ insert: "He doesn't know." }]);

    expect(await (await accept()).json()).toEqual({ outcome: 'missing' });
  });

  it('keeps what someone has typed into the words since', async () => {
    const window = await copy();
    const seen = Y.encodeStateVector(window);
    textOf(window).insert(7, 's', { auto_review: MARK });
    const update = Y.encodeStateAsUpdate(window, seen);
    const typed = await send('/api/document', { body: { yUpdate: update.toBase64() } });
    expect(typed.status).toBe(200);

    expect(await (await accept()).json()).toEqual({ outcome: 'changed' });
    expect(textOf(await copy()).toDelta()).toEqual([
      { insert: 'He ' },
      { insert: 'donts', attributes: { auto_review: MARK } },
      { insert: ' know.' },
    ]);
  });

  it('changes nothing for someone who may only read', async () => {
    expect((await accept('viewer-1')).status).toBe(403);
    expect(textOf(await copy()).toString()).toContain('dont');
  });
});
