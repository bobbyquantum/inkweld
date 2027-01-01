import { afterAll, afterEach, beforeAll, describe, expect, it, mock, spyOn } from 'bun:test';
import * as Y from 'yjs';

/**
 * GET /api/revisions on the Yjs Durable Object: the bulk-sync manifest. It
 * enumerates the project's documents and reports one revision token per
 * document from storage alone. Same cloudflare:workers stub approach as
 * yjs-do-destroy.test.ts, with an in-memory storage that supports the
 * reverse `list` the revision read relies on.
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
    async get(key: string) {
      return entries.get(key);
    },
    async list(opts: { prefix: string; limit?: number; startAfter?: string; reverse?: boolean }) {
      const keys = [...entries.keys()]
        .filter(
          (k) => k.startsWith(opts.prefix) && (opts.startAfter === undefined || k > opts.startAfter)
        )
        .sort();
      if (opts.reverse) keys.reverse();
      const sliced = opts.limit === undefined ? keys : keys.slice(0, opts.limit);
      return new Map(sliced.map((k) => [k, entries.get(k)]));
    },
    async put(key: string, value: unknown) {
      entries.set(key, value);
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) entries.delete(k);
    },
    async deleteAll() {
      entries.clear();
    },
  };
}

/** Storage holding an `elements` doc snapshot with the given rows. */
function storageWithElements(rows: Array<Record<string, unknown>>) {
  const doc = new Y.Doc();
  doc.getArray('elements').push(rows);
  return new Map<string, unknown>([
    ['doc:alice:proj:elements:snapshot', Y.encodeStateAsUpdate(doc)],
  ]);
}

let YjsProject: new (state: unknown, env: unknown) => { fetch(req: Request): Promise<Response> };
let projectService: { findByUsernameAndSlug: (...args: unknown[]) => Promise<unknown> };
let userService: { findById: (...args: unknown[]) => Promise<unknown> };
let collaborationService: { checkAccess: (...args: unknown[]) => Promise<unknown> };

describe('YjsProject DO GET /api/revisions', () => {
  beforeAll(async () => {
    ({ projectService } = await import('../src/services/project.service'));
    ({ userService } = await import('../src/services/user.service'));
    ({ collaborationService } = await import('../src/services/collaboration.service'));
    spyOn(userService, 'findById').mockImplementation(async (_db: unknown, id: unknown) => ({
      id,
      username: String(id),
      enabled: true,
      approved: true,
      sessionsValidFrom: null,
    }));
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
    (collaborationService.checkAccess as ReturnType<typeof spyOn>).mockRestore?.();
  });

  const exp = () => Math.floor(Date.now() / 1000) + 3600;

  async function revisions(entries: Map<string, unknown>): Promise<Response> {
    spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
      id: 'project-1',
      userId: 'owner-1',
    });
    const token = await signJwt({ userId: 'owner-1', username: 'alice', exp: exp() });
    const state = {
      storage: makeStorage(entries),
      getWebSockets: () => [],
      setWebSocketAutoResponse: () => {},
    };
    const doInstance = new YjsProject(state, { DATABASE_KEY: SECRET, DB: {} });
    return doInstance.fetch(
      new Request('https://yjs-do/api/revisions?documentId=alice:proj:elements', {
        headers: { Authorization: `Bearer ${token}` },
      })
    );
  }

  it('reports one token per document and ignores folders', async () => {
    const entries = storageWithElements([
      { id: 'folder-1', type: 'FOLDER', name: 'Folder' },
      { id: 'doc-a', type: 'ITEM', name: 'A' },
      { id: 'doc-b', type: 'ITEM', name: 'B' },
      { id: 'hero', type: 'WORLDBUILDING', name: 'Mira' },
    ]);
    entries.set('doc:alice:proj:elements:revision', new TextEncoder().encode('snapshot:tree'));
    entries.set('doc:alice:proj:hero:update:3000:00000000:cc', new Uint8Array([0, 2, 0]));
    entries.set('doc:alice:proj:doc-a:update:1000:00000000:aa', new Uint8Array([0, 2, 0]));
    entries.set('doc:alice:proj:doc-a:update:2000:00000000:bb', new Uint8Array([0, 2, 0]));

    const response = await revisions(entries);

    expect(response.status).toBe(200);
    const body = (await response.json()) as { documents: unknown[]; unsaved: string[] };
    expect(body.unsaved).toEqual([]);
    expect(body.documents).toEqual([
      { documentId: 'alice:proj:elements', revision: 'snapshot:tree' },
      {
        documentId: 'alice:proj:doc-a',
        revision: 'doc:alice:proj:doc-a:update:2000:00000000:bb',
      },
      // Never persisted: nothing to pull.
      { documentId: 'alice:proj:doc-b', revision: null },
      {
        documentId: 'alice:proj:hero',
        revision: 'doc:alice:proj:hero:update:3000:00000000:cc',
      },
    ]);
  });

  it('backfills a revision for a snapshot written without a marker', async () => {
    const entries = storageWithElements([{ id: 'doc-a', type: 'ITEM', name: 'A' }]);
    entries.set('doc:alice:proj:doc-a:snapshot', new Uint8Array([0, 0]));

    const response = await revisions(entries);

    const body = (await response.json()) as {
      documents: Array<{ documentId: string; revision: string | null; unknown?: boolean }>;
    };
    const entry = body.documents.find(({ documentId }) => documentId === 'alice:proj:doc-a');
    expect(entry?.revision).toMatch(/^snapshot:/);
    expect(entry?.unknown).toBeUndefined();
    expect(entries.has('doc:alice:proj:doc-a:revision')).toBe(true);
  });

  // GET /api/document shares this harness: it is how the MCP runtime reads an
  // elements doc on Workers, so every top-level type MCP reads must be present.
  it('GET /api/document serializes the elements doc types MCP reads', async () => {
    const doc = new Y.Doc();
    doc.getArray('elements').push([{ id: 'doc-a', type: 'ITEM', name: 'A' }]);
    doc.getArray('schemas').push([{ id: 'character-v1', name: 'Character', tabs: [] }]);
    doc.getArray('customRelationshipTypes').push([{ id: 'rival', name: 'Rival' }]);
    doc.getArray('publishPlans').push([{ id: 'plan-1', name: 'EPUB' }]);
    const meta = doc.getMap('projectMeta');
    meta.set('name', 'Novel');
    meta.set('pinnedElementIds', '["doc-a"]');
    doc.getArray('projectLists').push([{ id: 'pinnedElementIds', value: ['doc-a'] }]);
    const entries = new Map<string, unknown>([
      ['doc:alice:proj:elements:snapshot', Y.encodeStateAsUpdate(doc)],
    ]);

    spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
      id: 'project-1',
      userId: 'owner-1',
    });
    const token = await signJwt({ userId: 'owner-1', username: 'alice', exp: exp() });
    const state = {
      storage: makeStorage(entries),
      getWebSockets: () => [],
      setWebSocketAutoResponse: () => {},
    };
    const doInstance = new YjsProject(state, { DATABASE_KEY: SECRET, DB: {} });
    const response = await doInstance.fetch(
      new Request('https://yjs-do/api/document?documentId=alice:proj:elements/', {
        headers: { Authorization: `Bearer ${token}` },
      })
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body.elements).toEqual([{ id: 'doc-a', type: 'ITEM', name: 'A' }]);
    expect(body.schemas).toEqual([{ id: 'character-v1', name: 'Character', tabs: [] }]);
    expect(body.customRelationshipTypes).toEqual([{ id: 'rival', name: 'Rival' }]);
    expect(body.publishPlans).toEqual([{ id: 'plan-1', name: 'EPUB' }]);
    expect(body.projectMeta).toEqual({ name: 'Novel', pinnedElementIds: '["doc-a"]' });
    expect(body.projectLists).toEqual([{ id: 'pinnedElementIds', value: ['doc-a'] }]);
    // Types that are absent or empty are omitted rather than sent as empty values
    expect(body.relationships).toBeUndefined();
  });

  it('refuses without a token', async () => {
    const state = {
      storage: makeStorage(new Map()),
      getWebSockets: () => [],
      setWebSocketAutoResponse: () => {},
    };
    const doInstance = new YjsProject(state, { DATABASE_KEY: SECRET, DB: {} });
    const response = await doInstance.fetch(
      new Request('https://yjs-do/api/revisions?documentId=alice:proj:elements')
    );
    expect(response.status).toBe(401);
  });

  describe('access', () => {
    function makeDO(env: Record<string, unknown>) {
      const state = {
        storage: makeStorage(new Map()),
        getWebSockets: () => [],
        setWebSocketAutoResponse: () => {},
      };
      return new YjsProject(state, { DATABASE_KEY: SECRET, ...env });
    }

    async function call(
      doInstance: { fetch(req: Request): Promise<Response> },
      path: string,
      method = 'GET'
    ): Promise<Response> {
      const token = await signJwt({ userId: 'user-2', username: 'bob', exp: exp() });
      return doInstance.fetch(
        new Request(`https://yjs-do${path}?documentId=alice:proj:elements`, {
          method,
          headers: { Authorization: `Bearer ${token}` },
        })
      );
    }

    it('returns 503 when the DO has no D1 binding', async () => {
      const response = await call(makeDO({}), '/api/revisions');
      expect(response.status).toBe(503);
    });

    it('returns 403 for a user who is not a collaborator', async () => {
      spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
        id: 'project-1',
        userId: 'owner-1',
      });
      spyOn(collaborationService, 'checkAccess').mockResolvedValue({
        isOwner: false,
        canRead: false,
        canWrite: false,
        role: null,
      });
      const response = await call(makeDO({ DB: {} }), '/api/revisions');
      expect(response.status).toBe(403);
    });

    it('returns 403 when a read-only collaborator writes', async () => {
      spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
        id: 'project-1',
        userId: 'owner-1',
      });
      spyOn(collaborationService, 'checkAccess').mockResolvedValue({
        isOwner: false,
        canRead: true,
        canWrite: false,
        role: 'viewer',
      });
      const response = await call(makeDO({ DB: {} }), '/api/document', 'POST');
      expect(response.status).toBe(403);
    });
  });
});
