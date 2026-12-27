import { afterAll, afterEach, beforeAll, describe, expect, it, mock, spyOn } from 'bun:test';
import * as Y from 'yjs';

/**
 * GET /api/document on the Yjs Durable Object: the JSON view MCP tools read on
 * Cloudflare Workers. It must carry every shared type those tools read,
 * including the project-level ones the frontend keeps in the elements doc.
 * Also POST /api/document path updates, which MCP tools write with.
 * Same cloudflare:workers stub approach as yjs-do-revisions.test.ts.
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

let MAX_BATCH_DOCUMENTS: number;
let YjsProject: new (state: unknown, env: unknown) => { fetch(req: Request): Promise<Response> };
let projectService: { findByUsernameAndSlug: (...args: unknown[]) => Promise<unknown> };
let userService: { findById: (...args: unknown[]) => Promise<unknown> };

describe('YjsProject DO GET /api/document and /api/document-state', () => {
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
    ({ MAX_BATCH_DOCUMENTS } = await import('../src/services/yjs-worker.service'));
    ({ YjsProject } = (await import('../src/durable-objects/yjs-project.do')) as unknown as {
      YjsProject: typeof YjsProject;
    });
  });

  // One process runs every test file; do not leak the spy into other suites.
  afterAll(() => {
    (userService.findById as ReturnType<typeof spyOn>).mockRestore?.();
  });

  afterEach(() => {
    (projectService.findByUsernameAndSlug as ReturnType<typeof spyOn>).mockRestore?.();
  });

  /** Read `documentId` from a DO whose storage holds `doc` as that document's snapshot. */
  async function readDocument(documentId: string, doc?: Y.Doc): Promise<Record<string, unknown>> {
    spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
      id: 'project-1',
      userId: 'owner-1',
    });
    const entries = new Map<string, unknown>();
    if (doc) entries.set(`doc:${documentId}:snapshot`, Y.encodeStateAsUpdate(doc));
    const token = await signJwt({
      userId: 'owner-1',
      username: 'alice',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const state = {
      storage: makeStorage(entries),
      getWebSockets: () => [],
      setWebSocketAutoResponse: () => {},
    };
    const doInstance = new YjsProject(state, { DATABASE_KEY: SECRET, DB: {} });
    const res = await doInstance.fetch(
      new Request(`https://yjs-do/api/document?documentId=${encodeURIComponent(documentId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    );
    expect(res.status).toBe(200);
    return (await res.json()) as Record<string, unknown>;
  }

  it('returns the project-level shared types of the elements doc', async () => {
    const schema = { id: 'character', name: 'Character', tabs: [{ key: 'bio', fields: [] }] };
    const plan = { id: 'plan-1', name: 'Paperback', items: [{ id: 'i1', type: 'toc' }] };
    const relType = { id: 'rival', name: 'Rival', inverseLabel: 'Rival of' };

    const doc = new Y.Doc();
    doc.getArray('elements').push([{ id: 'e1', name: 'Hero', type: 'WORLDBUILDING' }]);
    doc.getArray('schemas').push([schema]);
    doc.getArray('publishPlans').push([plan]);
    doc.getArray('customRelationshipTypes').push([relType]);
    doc.getMap('projectMeta').set('name', 'My Novel');
    doc.getMap('projectMeta').set('coverMediaId', 'cover-1');
    doc.getMap('planTexts').set('plan-1/i2/customContent', 'To Mira.');
    doc.getMap('trash').set('e2', { id: 'e2', elements: [{ id: 'e2', name: 'Rival' }] });

    const data = await readDocument('alice:proj:elements', doc);
    expect(data.schemas).toEqual([schema]);
    expect(data.publishPlans).toEqual([plan]);
    expect(data.customRelationshipTypes).toEqual([relType]);
    expect(data.projectMeta).toEqual({ name: 'My Novel', coverMediaId: 'cover-1' });
    expect(data.planTexts).toEqual({ 'plan-1/i2/customContent': 'To Mira.' });
    expect(data.trash).toEqual({ e2: { id: 'e2', elements: [{ id: 'e2', name: 'Rival' }] } });
    expect(data.elements).toHaveLength(1);
  });

  it("returns a worldbuilding element's schema copy alongside its data", async () => {
    const doc = new Y.Doc();
    doc.getMap('worldbuilding').set('age', '34');
    doc.getMap('identity').set('description', 'A hero');
    doc.getMap('schema').set('baseHash', 'abc123');
    doc.getMap('schema').set('snapshot', { id: 'character', name: 'Character' });

    const data = await readDocument('alice:proj:e1', doc);
    expect(data.worldbuilding).toEqual({ age: '34' });
    expect(data.identity).toEqual({ description: 'A hero' });
    expect(data.schema).toEqual({
      baseHash: 'abc123',
      snapshot: { id: 'character', name: 'Character' },
    });
  });

  it('omits shared types that hold no data', async () => {
    expect(await readDocument('alice:proj:elements')).toEqual({});
  });

  it('serves the full Yjs state, and takes edits to a copy of it back as a yUpdate', async () => {
    spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
      id: 'project-1',
      userId: 'owner-1',
    });
    const stored = new Y.Doc();
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.insert(0, [new Y.XmlText('This are a test.')]);
    stored.getXmlFragment('prosemirror').insert(0, [paragraph]);
    const documentId = 'alice:proj:doc-1';
    const entries = new Map<string, unknown>([
      [`doc:${documentId}:snapshot`, Y.encodeStateAsUpdate(stored)],
    ]);
    const token = await signJwt({
      userId: 'owner-1',
      username: 'alice',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const doInstance = new YjsProject(
      {
        storage: makeStorage(entries),
        getWebSockets: () => [],
        setWebSocketAutoResponse: () => {},
      },
      { DATABASE_KEY: SECRET, DB: {} }
    );
    const url = (path: string) =>
      `https://yjs-do/api/${path}?documentId=${encodeURIComponent(`${documentId}/`)}`;
    const headers = { Authorization: `Bearer ${token}` };

    const stateRes = await doInstance.fetch(new Request(url('document-state'), { headers }));
    expect(stateRes.status).toBe(200);
    expect(stateRes.headers.get('Content-Type')).toBe('application/octet-stream');

    const copy = new Y.Doc();
    Y.applyUpdate(copy, new Uint8Array(await stateRes.arrayBuffer()));
    const before = Y.encodeStateVector(copy);
    const text = (copy.getXmlFragment('prosemirror').get(0) as Y.XmlElement).get(0) as Y.XmlText;
    expect(text.toString()).toBe('This are a test.');
    text.format(0, 4, { auto_review: { id: 's1' } });

    const update = Y.encodeStateAsUpdate(copy, before);
    const postRes = await doInstance.fetch(
      new Request(url('document'), {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ yUpdate: btoa(String.fromCodePoint(...update)) }),
      })
    );
    expect(postRes.status).toBe(200);

    const after = new Y.Doc();
    const againRes = await doInstance.fetch(new Request(url('document-state'), { headers }));
    Y.applyUpdate(after, new Uint8Array(await againRes.arrayBuffer()));
    const afterText = (after.getXmlFragment('prosemirror').get(0) as Y.XmlElement).get(
      0
    ) as Y.XmlText;
    expect(afterText.toDelta()[0]).toEqual({
      insert: 'This',
      attributes: { auto_review: { id: 's1' } },
    });
  });

  /** POST path updates to a DO holding `doc`, then read the document back. */
  async function postPathUpdates(
    doc: Y.Doc,
    updates: Array<{ path: string; value: unknown }>
  ): Promise<{ status: number; body: unknown; after: Y.Doc }> {
    spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
      id: 'project-1',
      userId: 'owner-1',
    });
    const documentId = 'alice:proj:planet-1';
    const entries = new Map<string, unknown>([
      [`doc:${documentId}:snapshot`, Y.encodeStateAsUpdate(doc)],
    ]);
    const token = await signJwt({
      userId: 'owner-1',
      username: 'alice',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const doInstance = new YjsProject(
      {
        storage: makeStorage(entries),
        getWebSockets: () => [],
        setWebSocketAutoResponse: () => {},
      },
      { DATABASE_KEY: SECRET, DB: {} }
    );
    const url = (path: string) =>
      `https://yjs-do/api/${path}?documentId=${encodeURIComponent(`${documentId}/`)}`;
    const headers = { Authorization: `Bearer ${token}` };
    const res = await doInstance.fetch(
      new Request(url('document'), {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      })
    );
    const after = new Y.Doc();
    const stateRes = await doInstance.fetch(new Request(url('document-state'), { headers }));
    Y.applyUpdate(after, new Uint8Array(await stateRes.arrayBuffer()));
    return { status: res.status, body: await res.json(), after };
  }

  it('creates missing nested maps for a dotted path (element created over MCP)', async () => {
    // What create_element used to leave: top-level keys only, no `description` map.
    const doc = new Y.Doc();
    doc.getMap('worldbuilding').set('schemaId', 'planet-v1');

    const { status, after } = await postPathUpdates(doc, [
      { path: 'worldbuilding.description.terrain', value: 'Glass dunes' },
    ]);

    expect(status).toBe(200);
    const description = after.getMap('worldbuilding').get('description');
    expect(description).toBeInstanceOf(Y.Map);
    expect(after.getMap('worldbuilding').toJSON()).toEqual({
      schemaId: 'planet-v1',
      description: { terrain: 'Glass dunes' },
    });
  });

  it('writes into an existing nested map without touching its siblings', async () => {
    const doc = new Y.Doc();
    const description = new Y.Map();
    doc.getMap('worldbuilding').set('description', description);
    description.set('climate', 'Dry');

    const { status, after } = await postPathUpdates(doc, [
      { path: 'worldbuilding.description.terrain', value: 'Dunes' },
    ]);

    expect(status).toBe(200);
    expect(after.getMap('worldbuilding').toJSON()).toEqual({
      description: { climate: 'Dry', terrain: 'Dunes' },
    });
  });

  it('refuses a dotted path through a text value with a 400 and applies nothing', async () => {
    const doc = new Y.Doc();
    doc.getMap('worldbuilding').set('description', 'Legacy text');

    const { status, body, after } = await postPathUpdates(doc, [
      { path: 'worldbuilding.summary', value: 'New' },
      { path: 'worldbuilding.description.terrain', value: 'Dunes' },
    ]);

    expect(status).toBe(400);
    expect((body as { error: string }).error).toContain('"description" holds a string value');
    expect(after.getMap('worldbuilding').toJSON()).toEqual({ description: 'Legacy text' });
  });

  it('refuses a value in place of nested ones with a 400 and applies nothing', async () => {
    const doc = new Y.Doc();
    doc.getMap('worldbuilding').set('personality', new Y.Map([['traits', ['Curious']]]));

    const { status, body, after } = await postPathUpdates(doc, [
      { path: 'worldbuilding.summary', value: 'New' },
      { path: 'worldbuilding.personality', value: 'Curious, kind and stubborn.' },
    ]);

    expect(status).toBe(400);
    expect((body as { error: string }).error).toContain(
      '"personality": it holds nested values that would be lost (traits)'
    );
    expect(after.getMap('worldbuilding').toJSON()).toEqual({
      personality: { traits: ['Curious'] },
    });
  });

  it('refuses updates that stand in the way of each other and applies nothing', async () => {
    const { status, body, after } = await postPathUpdates(new Y.Doc(), [
      { path: 'identity.description', value: 'New' },
      { path: 'worldbuilding.group.child', value: 'one' },
      { path: 'worldbuilding.group', value: 'text' },
    ]);

    expect(status).toBe(400);
    expect((body as { error: string }).error).toContain('both "group" and "group.child"');
    expect(after.getMap('identity').toJSON()).toEqual({});
    expect(after.getMap('worldbuilding').toJSON()).toEqual({});
  });

  it('replaces a stored object with another one', async () => {
    const doc = new Y.Doc();
    doc.getMap('schema').set('snapshot', { id: 'planet-v1', version: 1 });

    const { status, after } = await postPathUpdates(doc, [
      { path: 'schema.snapshot', value: { id: 'planet-v1', version: 2 } },
    ]);

    expect(status).toBe(200);
    expect(after.getMap('schema').toJSON()).toEqual({
      snapshot: { id: 'planet-v1', version: 2 },
    });
  });

  describe('GET /api/documents (batch)', () => {
    /** A DO holding one snapshot per `docs` entry, keyed by element id. */
    async function batchFetch(
      docs: Record<string, Y.Doc>,
      query: string
    ): Promise<{ status: number; body: Record<string, unknown> }> {
      spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
        id: 'project-1',
        userId: 'owner-1',
      });
      const entries = new Map<string, unknown>();
      for (const [id, doc] of Object.entries(docs)) {
        entries.set(`doc:alice:proj:${id}:snapshot`, Y.encodeStateAsUpdate(doc));
      }
      const token = await signJwt({
        userId: 'owner-1',
        username: 'alice',
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      const doInstance = new YjsProject(
        {
          storage: makeStorage(entries),
          getWebSockets: () => [],
          setWebSocketAutoResponse: () => {},
        },
        { DATABASE_KEY: SECRET, DB: {} }
      );
      const res = await doInstance.fetch(
        new Request(
          `https://yjs-do/api/documents?documentId=${encodeURIComponent('alice:proj:elements')}${query}`,
          { headers: { Authorization: `Bearer ${token}` } }
        )
      );
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    }

    function worldbuildingDoc(age: string): Y.Doc {
      const doc = new Y.Doc();
      doc.getMap('worldbuilding').set('age', age);
      doc.getMap('identity').set('description', `Aged ${age}`);
      return doc;
    }

    it('returns each element document, keyed by element id, in one response', async () => {
      const { status, body } = await batchFetch(
        { e1: worldbuildingDoc('34'), e2: worldbuildingDoc('70') },
        '&elementId=e1&elementId=e2&elementId=e3'
      );
      expect(status).toBe(200);
      expect(body.failed).toEqual([]);
      expect(body.documents).toEqual({
        e1: { worldbuilding: { age: '34' }, identity: { description: 'Aged 34' } },
        e2: { worldbuilding: { age: '70' }, identity: { description: 'Aged 70' } },
        // Never written: an empty document, as GET /api/document reports it.
        e3: {},
      });
    });

    it('keeps an element id that names an Object prototype key', async () => {
      const { status, body } = await batchFetch(
        { ['__proto__']: worldbuildingDoc('1') },
        '&elementId=__proto__'
      );
      expect(status).toBe(200);
      expect(Object.keys(body.documents as object)).toEqual(['__proto__']);
      expect(body.failed).toEqual([]);
    });

    it('refuses an empty batch and one over the limit', async () => {
      expect((await batchFetch({}, '')).status).toBe(400);
      const tooMany = Array.from({ length: MAX_BATCH_DOCUMENTS + 1 }, (_, i) => `&elementId=e${i}`);
      expect((await batchFetch({}, tooMany.join(''))).status).toBe(400);
    });

    it('refuses an element id that could name another document', async () => {
      expect(
        (await batchFetch({}, `&elementId=${encodeURIComponent('bob:other:e1')}`)).status
      ).toBe(400);
      expect((await batchFetch({}, `&elementId=${encodeURIComponent('e1/')}`)).status).toBe(400);
    });
  });
});
