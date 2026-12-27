/**
 * The `tabKey` argument of the document, comment and canvas tools, and what
 * the other tools show of prose and canvas tabs. Every case runs against the
 * Bun runtime (a spied `yjsService`) and against Workers with the real
 * Durable Object behind the namespace, since the two read and write the
 * element's document by different routes.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import {
  canvasMetadataKey,
  readCanvasContents,
  tabCanvasId,
  writeCanvasEdit,
} from '@inkweld/canvas';
import {
  PROSE_TABS_SNAPSHOT_KEY,
  proseTabDocumentId,
  proseTabFragmentName,
} from '@inkweld/project-library';
import { parseXmlToYjsNodes } from '@inkweld/prosemirror/xml';
import * as Y from 'yjs';
import '../src/mcp';
import { handleMcpRequest } from '../src/mcp/mcp.handler';
import { MCP_PERMISSIONS } from '../src/mcp/mcp-permissions';
import { MCP_PROTOCOL_VERSION, META_KEYS } from '../src/mcp/mcp.types';
import { activityService } from '../src/services/activity.service';
import { commentService } from '../src/services/comment.service';
import { documentSnapshotService } from '../src/services/document-snapshot.service';
import { FileStorageService } from '../src/services/file-storage.service';
import { projectService } from '../src/services/project.service';
import { userService } from '../src/services/user.service';
import { yjsService } from '../src/services/yjs.service';
import { yjsFragmentToXml } from '../src/utils/xml-utils';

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

type DurableObject = { fetch(req: Request): Promise<Response> };
let YjsProject: new (state: unknown, env: unknown) => DurableObject;

beforeAll(async () => {
  ({ YjsProject } = (await import('../src/durable-objects/yjs-project.do')) as unknown as {
    YjsProject: typeof YjsProject;
  });
});

interface ToolJson {
  result?: {
    content?: { text: string }[];
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
  };
  error?: { message: string };
}

type Call = (name: string, args?: Record<string, unknown>) => Promise<ToolJson>;

/** A project on one of the runtimes. */
interface World {
  call: Call;
  /** The stored document of an element, or of the project (`elements`). */
  doc(id: string): Promise<Y.Doc>;
}

async function rpc(
  name: string,
  args: Record<string, unknown>,
  runtime: { env?: unknown; authToken?: string } = {}
): Promise<ToolJson> {
  const mcpContext = {
    type: 'oauth',
    userId: 'owner-1',
    username: 'alice',
    grants: [
      {
        projectId: 'id-novel',
        username: 'alice',
        slug: 'novel',
        role: 'admin',
        permissions: Object.values(MCP_PERMISSIONS),
      },
    ],
    ...runtime,
  };
  const body = {
    jsonrpc: '2.0',
    method: 'tools/call',
    id: 1,
    params: {
      name,
      arguments: { project: 'alice/novel', elementId: 'elara', ...args },
      _meta: {
        [META_KEYS.protocolVersion]: MCP_PROTOCOL_VERSION,
        [META_KEYS.clientInfo]: { name: 'test', version: '1.0.0' },
        [META_KEYS.clientCapabilities]: {},
      },
    },
  };
  const c = {
    req: { header: () => undefined, json: async () => body },
    get: (key: string) => (key === 'mcpContext' ? mcpContext : {}),
    json: (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status }),
  };
  return (await (await handleMcpRequest(c as never)).json()) as ToolJson;
}

const textOf = (json: ToolJson): string => json.result?.content?.[0]?.text ?? '';

const spies: Array<{ mockRestore: () => void }> = [];

afterEach(() => {
  while (spies.length > 0) spies.pop()?.mockRestore();
});

// A key that has to be encoded in ids, as a key typed in the template editor can.
const LORE = 'back story/1';

const SCHEMA = {
  id: 'hero-v1',
  name: 'Hero',
  icon: 'person',
  description: '',
  version: 1,
  tabs: [
    {
      key: 'basics',
      label: 'Basics',
      fields: [{ key: 'motto', label: 'Motto', type: 'text' }],
    },
    { key: LORE, label: 'Backstory', type: 'prose', fields: [] },
    { key: 'notes', label: 'Notes', type: 'prose', fields: [] },
    { key: 'map', label: 'Map', type: 'canvas', fields: [] },
  ],
};

const LAYER = { id: 'l1', name: 'Layer 1', visible: true, locked: false, opacity: 1, order: 0 };

const STORY =
  '<paragraph>Born by the sea.</paragraph>' +
  '<heading level="1">Exile</heading>' +
  '<paragraph>She left at nine.</paragraph>';

function setProse(doc: Y.Doc, tabKey: string, xml: string): void {
  doc
    .getXmlFragment(proseTabFragmentName(tabKey))
    .insert(0, parseXmlToYjsNodes(Y, xml) as Y.XmlElement[]);
}

const proseOf = (doc: Y.Doc, tabKey: string): string =>
  yjsFragmentToXml(doc.getXmlFragment(proseTabFragmentName(tabKey)));

function seedDocs(): Record<string, Y.Doc> {
  const elements = new Y.Doc();
  elements.getArray('elements').push(
    [
      { id: 'elara', name: 'Elara', type: 'WORLDBUILDING', schemaId: 'hero-v1' },
      { id: 'town', name: 'Town', type: 'WORLDBUILDING', schemaId: 'hero-v1' },
      { id: 'doc-1', name: 'Chapter', type: 'ITEM' },
    ].map((e, order) => ({ ...e, parentId: null, level: 0, order }))
  );
  elements.getArray('schemas').push([SCHEMA]);

  const elara = new Y.Doc();
  elara.getMap('worldbuilding').set('schemaId', 'hero-v1');
  elara.getMap('worldbuilding').set('motto', 'Onward');
  elara.getMap('schema').set('snapshot', SCHEMA);
  setProse(elara, LORE, STORY);

  // Without a copy of its own, an element uses the shared template.
  const town = new Y.Doc();
  town.getMap('worldbuilding').set('schemaId', 'hero-v1');

  const chapter = new Y.Doc();
  chapter
    .getXmlFragment('prosemirror')
    .insert(0, parseXmlToYjsNodes(Y, '<paragraph>Once.</paragraph>') as Y.XmlElement[]);

  return { elements, elara, town, 'doc-1': chapter };
}

function onBun(docs: Record<string, Y.Doc>): World {
  const open = (id: string) => (docs[id] ??= new Y.Doc());
  const byDocId = (docId: string) => open(docId.replace('alice:novel:', '').replace(/\/$/, ''));
  spies.push(
    spyOn(yjsService, 'getDocument').mockImplementation(((docId: string) =>
      Promise.resolve({ doc: byDocId(docId) })) as never),
    spyOn(yjsService, 'getElements').mockImplementation((() =>
      Promise.resolve(open('elements').getArray('elements').toArray())) as never)
  );
  return { call: (name, args = {}) => rpc(name, args), doc: (id) => Promise.resolve(open(id)) };
}

async function signToken(): Promise<string> {
  const encode = (value: unknown) => btoa(JSON.stringify(value));
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({
    userId: 'owner-1',
    username: 'alice',
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${btoa(String.fromCharCode(...new Uint8Array(signature)))}`;
}

function memoryStorage(entries: Map<string, unknown>) {
  return {
    get: (key: string) => Promise.resolve(entries.get(key)),
    list: (opts: { prefix: string; limit?: number; startAfter?: string; reverse?: boolean }) => {
      const keys = [...entries.keys()]
        .filter((k) => k.startsWith(opts.prefix) && (!opts.startAfter || k > opts.startAfter))
        .sort();
      if (opts.reverse) keys.reverse();
      return Promise.resolve(new Map(keys.slice(0, opts.limit).map((k) => [k, entries.get(k)])));
    },
    put: (key: string, value: unknown) => {
      entries.set(key, value);
      return Promise.resolve();
    },
    delete: (keys: string | string[]) => {
      for (const key of [keys].flat()) entries.delete(key);
      return Promise.resolve();
    },
  };
}

async function onWorkers(docs: Record<string, Y.Doc>): Promise<World> {
  spies.push(
    spyOn(userService, 'findById').mockResolvedValue({
      id: 'owner-1',
      username: 'alice',
      enabled: true,
      approved: true,
      sessionsValidFrom: null,
    } as never),
    spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
      id: 'id-novel',
      userId: 'owner-1',
    } as never),
    // LevelDB cannot run there, so nothing may ask for it.
    spyOn(yjsService, 'getDocument').mockRejectedValue(new Error('yjsService used on Workers'))
  );
  const entries = new Map<string, unknown>(
    Object.entries(docs).map(([id, doc]) => [
      `doc:alice:novel:${id}:snapshot`,
      Y.encodeStateAsUpdate(doc),
    ])
  );
  const object = new YjsProject(
    {
      storage: memoryStorage(entries),
      getWebSockets: () => [],
      setWebSocketAutoResponse: () => {},
    },
    { DATABASE_KEY: SECRET, DB: {} }
  );
  const authToken = await signToken();
  const env = {
    YJS_PROJECTS: { idFromName: (name: string) => ({ toString: () => name }), get: () => object },
  };
  return {
    call: (name, args = {}) => rpc(name, args, { env, authToken }),
    doc: async (id) => {
      const res = await object.fetch(
        new Request(
          `https://yjs-do/api/document-state?documentId=${encodeURIComponent(`alice:novel:${id}/`)}`,
          { headers: { Authorization: `Bearer ${authToken}` } }
        )
      );
      const doc = new Y.Doc();
      Y.applyUpdate(doc, new Uint8Array(await res.arrayBuffer()));
      return doc;
    },
  };
}

const RUNTIMES: [string, (docs: Record<string, Y.Doc>) => World | Promise<World>][] = [
  ['Bun', onBun],
  ['Workers', onWorkers],
];

describe.each(RUNTIMES)('worldbuilding tabs on %s', (_runtime, start) => {
  function stubActivity() {
    const activity = spyOn(activityService, 'recordOrCoalesceEdit').mockResolvedValue(undefined);
    spies.push(activity);
    return activity;
  }

  describe('reading prose', () => {
    it('returns the text of a tab in every format', async () => {
      const { call } = await start(seedDocs());
      const xml = await call('get_document_content', { tabKey: LORE });
      expect(textOf(xml)).toBe(STORY);
      expect(xml.result?.structuredContent).toMatchObject({ elementId: 'elara', tabKey: LORE });

      const markdown = await call('get_document_content', { tabKey: LORE, format: 'markdown' });
      expect(textOf(markdown)).toContain('# Exile');
      const text = await call('get_document_content', { tabKey: LORE, format: 'text' });
      expect(textOf(text)).toContain('She left at nine.');
      expect(textOf(text)).not.toContain('<');
    });

    it('reads one section, and lists the sections', async () => {
      const { call } = await start(seedDocs());
      const section = await call('get_document_content', { tabKey: LORE, section: 'Exile' });
      expect(textOf(section)).toBe(STORY.slice(STORY.indexOf('<heading')));
      expect(section.result?.structuredContent).toMatchObject({ tabKey: LORE });

      const outline = await call('get_document_outline', { tabKey: LORE });
      expect(outline.result?.structuredContent).toMatchObject({
        elementId: 'elara',
        tabKey: LORE,
        sections: [{ index: 0 }, { index: 1, heading: 'Exile' }],
      });
    });

    it('reads a tab nobody has written in as empty', async () => {
      const { call } = await start(seedDocs());
      const json = await call('get_document_content', { tabKey: 'notes' });
      expect(json.result?.isError).toBeUndefined();
      expect(json.result?.structuredContent).toMatchObject({ tabKey: 'notes', content: '' });
    });
  });

  describe('writing prose', () => {
    it("replaces one tab's text and nothing else", async () => {
      const activity = stubActivity();
      const { call, doc } = await start(seedDocs());
      const json = await call('update_document_content', {
        tabKey: LORE,
        format: 'markdown',
        content: 'A new life.',
      });
      expect(json.result?.structuredContent).toMatchObject({
        tabKey: LORE,
        wordCount: 3,
        previousWordCount: 9,
        wordsDelta: -6,
      });
      const elara = await doc('elara');
      expect(proseOf(elara, LORE)).toBe('<paragraph>A new life.</paragraph>');
      expect(elara.getXmlFragment('prosemirror')).toHaveLength(0);
      expect(elara.getMap('worldbuilding').get('motto')).toBe('Onward');
      expect(activity.mock.calls[0][1]).toMatchObject({
        entityId: 'elara',
        metadata: { tabKey: LORE },
      });
    });

    it('edits one section of a tab', async () => {
      stubActivity();
      const { call, doc } = await start(seedDocs());
      const json = await call('update_document_section', {
        tabKey: LORE,
        section: 'Exile',
        operation: 'append',
        content: '<paragraph>And came back.</paragraph>',
      });
      expect(json.result?.structuredContent).toMatchObject({ success: true, tabKey: LORE });
      expect(proseOf(await doc('elara'), LORE)).toBe(
        `${STORY}<paragraph>And came back.</paragraph>`
      );
    });

    it('writes to an element that uses the shared template', async () => {
      stubActivity();
      const { call, doc } = await start(seedDocs());
      const json = await call('update_document_content', {
        elementId: 'town',
        tabKey: 'notes',
        content: '<paragraph>Walled.</paragraph>',
      });
      expect(json.result?.isError).toBeUndefined();
      expect(proseOf(await doc('town'), 'notes')).toBe('<paragraph>Walled.</paragraph>');
    });
  });

  it.each([
    ['get_document_content', {}],
    ['get_document_outline', {}],
    ['list_comments', {}],
    ['update_document_content', { content: '<paragraph>x</paragraph>' }],
    [
      'update_document_section',
      { sectionIndex: 0, operation: 'append', content: '<paragraph>x</paragraph>' },
    ],
    ['get_canvas', {}],
    ['edit_canvas', { add: [{ type: 'pin', label: 'x' }] }],
    ['render_canvas', {}],
  ])('%s refuses a tab that is not there or holds something else', async (name, args) => {
    const { call } = await start(seedDocs());
    const canvas = name.includes('canvas');
    const refusal = async (extra: Record<string, unknown>) => {
      const json = await call(name, { ...args, ...extra });
      expect(json.result?.isError).toBe(true);
      return textOf(json);
    };
    const missing = await refusal({ tabKey: 'nope' });
    expect(missing).toContain('has no tab "nope"');
    expect(missing).toContain(canvas ? '"map"' : `"${LORE}", "notes"`);
    expect(await refusal({ tabKey: 'basics' })).toContain('is a fields tab');
    expect(await refusal({ tabKey: canvas ? 'notes' : 'map' })).toContain(
      canvas ? 'is a prose tab' : 'is a canvas tab'
    );
    expect(await refusal({ tabKey: LORE, elementId: 'doc-1' })).toContain('leave it out');
    expect(await refusal({ tabKey: ['notes'] })).toContain('tabKey must be a string');
  });

  it('says to pass tabKey when a worldbuilding element is written to without it', async () => {
    const { call } = await start(seedDocs());
    const prose = await call('update_document_content', { content: '<paragraph>x</paragraph>' });
    expect(prose.result?.isError).toBe(true);
    expect(textOf(prose)).toContain('pass its tabKey');
    const canvas = await call('get_canvas');
    expect(canvas.result?.isError).toBe(true);
    expect(textOf(canvas)).toContain('pass its tabKey');
  });

  it.each(['get_document_content', 'get_document_outline', 'list_comments'])(
    '%s names the prose tabs when read without tabKey',
    async (name) => {
      const { call } = await start(seedDocs());
      const json = await call(name);
      expect(json.result?.isError).toBe(true);
      expect(textOf(json)).toContain(
        `Pass tabKey to read one. Its prose tabs: "${LORE}", "notes".`
      );
    }
  );

  it.each([
    ['bare text', 'The bell broke.', 'wrap bare text in a <paragraph>'],
    ['HTML', '<p>The bell broke.</p>', 'has no <p>'],
    [
      'a list without paragraphs',
      '<bullet_list><list_item>x</list_item></bullet_list>',
      "can't hold bare text",
    ],
    ['tags that do not nest', '<paragraph><bold>x</paragraph></bold>', 'could not parse content'],
  ])('refuses %s, which the editor cannot show', async (_what, content, reason) => {
    const { call, doc } = await start(seedDocs());
    for (const args of [
      { tabKey: LORE, content },
      { elementId: 'doc-1', content },
    ]) {
      const json = await call('update_document_content', args);
      expect(json.result?.isError).toBe(true);
      expect(textOf(json)).toContain(reason);
    }
    expect(proseOf(await doc('elara'), LORE)).toBe(STORY);
  });

  describe('comments', () => {
    const THREAD = '11111111-1111-4111-8111-111111111111';
    const documentId = proseTabDocumentId('alice:novel:elara', LORE);
    const thread = {
      id: THREAD,
      documentId,
      projectId: 'id-novel',
      authorName: 'Alice',
      resolved: false,
      createdAt: 1,
      updatedAt: 1,
      messages: [{ id: 'm1', threadId: THREAD, text: 'Why the sea?', createdAt: 1 }],
    };

    function commentedDocs() {
      const docs = seedDocs();
      const paragraph = docs.elara
        .getXmlFragment(proseTabFragmentName(LORE))
        .get(0) as Y.XmlElement;
      (paragraph.get(0) as Y.XmlText).format(12, 3, {
        comment: { commentId: THREAD, preview: '', messageCount: 1, resolved: false },
      });
      return docs;
    }

    it('lists the threads of a tab with the text they are on', async () => {
      const list = spyOn(commentService, 'listByDocumentId').mockResolvedValue([thread] as never);
      spies.push(list);
      const { call } = await start(commentedDocs());
      const json = await call('list_comments', { tabKey: LORE });
      expect(list.mock.calls[0].slice(1)).toEqual(['id-novel', documentId]);
      expect(json.result?.structuredContent).toMatchObject({
        elementId: 'elara',
        tabKey: LORE,
        threads: [{ threadId: THREAD, anchoredText: 'sea' }],
      });
    });

    it('replies to and resolves a thread, refreshing its mark in the tab', async () => {
      const latest = { ...thread.messages[0], id: 'm2', text: 'For the storm.' };
      spies.push(
        spyOn(commentService, 'findById').mockResolvedValue({ ...thread, resolved: true } as never),
        spyOn(commentService, 'addMessage').mockResolvedValue(latest as never),
        spyOn(commentService, 'getThread').mockResolvedValue({
          ...thread,
          messages: [...thread.messages, latest],
        } as never),
        spyOn(commentService, 'resolve').mockResolvedValue(undefined as never),
        spyOn(activityService, 'record').mockResolvedValue(undefined as never)
      );
      const { call, doc } = await start(commentedDocs());

      const expected = { elementId: 'elara', tabKey: LORE, markUpdated: true };
      const reply = await call('reply_to_comment', {
        elementId: undefined,
        threadId: THREAD,
        text: latest.text,
      });
      expect(reply.result?.structuredContent).toMatchObject(expected);
      const resolved = await call('resolve_comment', { elementId: undefined, threadId: THREAD });
      expect(resolved.result?.structuredContent).toMatchObject(expected);

      const xml = proseOf(await doc('elara'), LORE);
      expect(xml).toContain('messageCount="2"');
      // Public readers receive marks, so they hold no message text.
      expect(xml).not.toContain('For the storm.');
      expect(xml).toContain('resolved="true"');
    });
  });

  describe('canvas', () => {
    const canvasId = tabCanvasId('elara', 'map');

    it('draws on a tab, linking and mirroring it for its element', async () => {
      const activity = stubActivity();
      const { call, doc } = await start(seedDocs());
      const json = await call('edit_canvas', {
        tabKey: 'map',
        add: [{ id: 'p1', type: 'pin', label: 'Home', linkedElementId: 'town' }],
      });
      expect(json.result?.structuredContent).toMatchObject({
        success: true,
        elementId: 'elara',
        tabKey: 'map',
        created: ['p1'],
      });

      const elements = await doc('elements');
      const contents = readCanvasContents(elements, canvasId);
      expect(contents?.objects).toMatchObject([{ id: 'p1', label: 'Home' }]);
      expect(readCanvasContents(elements, 'elara')).toBeNull();
      expect(elements.getArray('relationships').toArray()).toMatchObject([
        { sourceElementId: 'elara', targetElementId: 'town' },
      ]);
      const owners = elements
        .getArray<{ id: string; metadata?: Record<string, string> }>('elements')
        .toArray()
        .filter((e) => e.id === 'elara');
      expect(owners).toHaveLength(1);
      expect(JSON.parse(owners[0].metadata?.[canvasMetadataKey(canvasId)] ?? 'null')).toEqual(
        contents
      );
      expect(activity.mock.calls[0][1]).toMatchObject({
        entityId: 'elara',
        metadata: { format: 'canvas', tabKey: 'map' },
      });

      const read = await call('get_canvas', { tabKey: 'map' });
      expect(read.result?.structuredContent).toMatchObject({
        elementId: 'elara',
        tabKey: 'map',
        objectCount: 1,
      });
    });

    it('keeps what a tab so far only has in the metadata of its element', async () => {
      stubActivity();
      const docs = seedDocs();
      const source = new Y.Doc();
      writeCanvasEdit(Y, source, 'x', { layers: [LAYER], background: '#123456' });
      const elements = docs.elements.getArray<Record<string, unknown>>('elements');
      const elara = elements.get(0);
      elements.delete(0, 1);
      elements.insert(0, [
        {
          ...elara,
          metadata: {
            [canvasMetadataKey(canvasId)]: JSON.stringify(readCanvasContents(source, 'x')),
          },
        },
      ]);
      const { call, doc } = await start(docs);
      await call('edit_canvas', { tabKey: 'map', add: [{ type: 'pin', label: 'a' }] });
      expect(readCanvasContents(await doc('elements'), canvasId)).toMatchObject({
        layers: [LAYER],
        background: '#123456',
        objects: [{ label: 'a' }],
      });
    });
  });

  describe('other tools', () => {
    beforeEach(() => {
      // The image probe of get_element_full.
      spies.push(spyOn(FileStorageService.prototype, 'projectFileExists').mockResolvedValue(false));
    });

    it('get_element_full shows the tabs, without the canvas snapshots', async () => {
      stubActivity();
      const { call } = await start(seedDocs());
      await call('edit_canvas', { tabKey: 'map', add: [{ type: 'pin', label: 'Home' }] });
      const full = JSON.parse(textOf(await call('get_element_full'))) as Record<string, unknown>;
      expect(full.tabs).toEqual([
        {
          key: LORE,
          label: 'Backstory',
          type: 'prose',
          wordCount: 9,
          text: expect.stringContaining('# Exile'),
        },
        { key: 'notes', label: 'Notes', type: 'prose', wordCount: 0, text: '' },
        { key: 'map', label: 'Map', type: 'canvas' },
      ]);
      expect(JSON.stringify(full.element)).not.toContain('canvasConfig');
    });

    it('get_element_full cuts a long text and says so', async () => {
      const docs = seedDocs();
      setProse(docs.elara, 'notes', `<paragraph>${'word '.repeat(2000)}</paragraph>`);
      const { call } = await start(docs);
      const full = JSON.parse(textOf(await call('get_element_full'))) as {
        tabs: { text: string; truncated?: boolean; wordCount: number }[];
      };
      expect(full.tabs[1]).toMatchObject({ truncated: true, wordCount: 2000 });
      expect(full.tabs[1].text).toHaveLength(4000);
    });

    it('search_worldbuilding finds prose, showing where it matched', async () => {
      const docs = seedDocs();
      const long = `${'filler '.repeat(100)}griffin ${'filler '.repeat(100)}`;
      setProse(docs.elara, 'notes', `<paragraph>${long}</paragraph>`);
      // Kept when its tab was removed, but no tool can open it.
      setProse(docs.elara, 'gone', '<paragraph>basilisk</paragraph>');
      const { call } = await start(docs);
      const search = (query: string) =>
        call('search_worldbuilding', { elementId: undefined, query });

      const found = await search('griffin');
      expect(found.result?.structuredContent).toMatchObject({
        total: 1,
        results: [{ elementId: 'elara', matchedField: 'prose.notes' }],
      });
      const [match] = (found.result?.structuredContent as { results: { matchedValue: string }[] })
        .results;
      expect(match.matchedValue).toContain('griffin');
      expect(match.matchedValue.length).toBeLessThanOrEqual(201);

      const removed = await search('basilisk');
      expect(removed.result?.structuredContent).toMatchObject({ total: 0 });
    });

    it('create_snapshot carries the prose tabs beside the fields', async () => {
      const create = spyOn(documentSnapshotService, 'create').mockResolvedValue({
        id: 's1',
        name: 'Before',
        createdAt: new Date(0),
      } as never);
      spies.push(create, spyOn(activityService, 'record').mockResolvedValue(undefined as never));
      const { call } = await start(seedDocs());
      const json = await call('create_snapshot', { name: 'Before' });
      expect(json.result?.isError).toBeUndefined();
      expect(create.mock.calls[0][1].worldbuildingData).toEqual({
        schemaId: 'hero-v1',
        motto: 'Onward',
        [PROSE_TABS_SNAPSHOT_KEY]: { [LORE]: STORY },
      });
      expect(create.mock.calls[0][1].wordCount).toBe(9);

      await call('create_snapshot', { elementId: 'town', name: 'Empty' });
      expect(create.mock.calls[1][1].worldbuildingData).toEqual({
        schemaId: 'hero-v1',
        [PROSE_TABS_SNAPSHOT_KEY]: {},
      });
    });
  });
});
