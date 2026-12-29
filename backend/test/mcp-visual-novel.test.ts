/**
 * Tests for the visual novel tools and for writing their story blocks as
 * document XML. What `update_visual_novel` accepts is tested in
 * `packages/inkweld-visual-novel`; these cover the storage: the Bun runtime
 * with a spied `yjsService`, Workers with a faked Durable Object.
 */
import { describe, it, expect, afterEach, spyOn } from 'bun:test';
import { applyXmlToYjsFragment, serializeYjsFragmentToXml } from '@inkweld/prosemirror/xml';
import { readNovelConfig, STORY_XML_HELP, type NovelConfig } from '@inkweld/visual-novel';
import * as Y from 'yjs';
import '../src/mcp';
import { handleMcpRequest } from '../src/mcp/mcp.handler';
import { MCP_PROTOCOL_VERSION, META_KEYS } from '../src/mcp/mcp.types';
import { MCP_PERMISSIONS } from '../src/mcp/mcp-permissions';
import { activityService } from '../src/services/activity.service';
import { yjsService } from '../src/services/yjs.service';
import type { DurableObjectNamespace } from '../src/types/cloudflare';

const READ = [MCP_PERMISSIONS.READ_ELEMENTS];
const WRITE = [MCP_PERMISSIONS.READ_ELEMENTS, MCP_PERMISSIONS.WRITE_ELEMENTS];

interface ToolJson {
  result?: {
    tools?: { name: string }[];
    content?: { text: string }[];
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
  };
  error?: { message: string };
}

interface CallOptions {
  permissions?: string[];
  env?: Record<string, unknown>;
}

async function rpc(
  method: string,
  params: Record<string, unknown>,
  options: CallOptions = {}
): Promise<ToolJson> {
  const mcpContext = {
    type: 'oauth',
    userId: 'u1',
    username: 'alice',
    grants: [
      {
        projectId: 'id-novel',
        username: 'alice',
        slug: 'novel',
        role: 'editor',
        permissions: options.permissions ?? WRITE,
      },
    ],
    ...(options.env ? { env: options.env, authToken: 'token' } : {}),
  };
  const body = {
    jsonrpc: '2.0',
    method,
    id: 1,
    params: {
      ...params,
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
  const res = await handleMcpRequest(c as never);
  return (await res.json()) as ToolJson;
}

function call(name: string, args: Record<string, unknown> = {}, options: CallOptions = {}) {
  const novel = name.endsWith('_visual_novel') ? { elementId: 'vn' } : {};
  return rpc(
    'tools/call',
    { name, arguments: { project: 'alice/novel', ...novel, ...args } },
    options
  );
}

const errorOf = (json: ToolJson) => {
  expect(json.result?.isError).toBe(true);
  return json.result?.content?.[0]?.text;
};

function novelElement(config: Partial<NovelConfig> = {}) {
  return {
    id: 'vn',
    name: 'The Foundry',
    type: 'VISUAL_NOVEL',
    parentId: null,
    level: 0,
    order: 0,
    version: 0,
    metadata: { color: 'red', visualNovelConfig: JSON.stringify(config) },
  };
}

/** A row with every field that the app stores, so that nothing has to change it. */
const row = (id: string, name: string, type: string, order: number) => ({
  id,
  name,
  type,
  parentId: null,
  level: 0,
  order,
  expandable: false,
  version: 0,
  metadata: {},
});
const OTHER_ELEMENTS = [
  row('ch1', 'Bait', 'ITEM', 1),
  row('ch2', 'Switch', 'ITEM', 2),
  row('juno', 'Juno', 'WORLDBUILDING', 3),
];

const CHAPTER =
  '<speech speakerName="J" speakerId="juno"><dialogue>Well?</dialogue></speech>' +
  '<choice target="foundry" when="charm >= 3 and charm &lt; 9" effects="charm += 1" once="true" locked="hide">Where is it?</choice>' +
  '<choice target="chapter:ch2">Move on.</choice>' +
  '<passage id="foundry">The foundry</passage>' +
  '<paragraph>Smoke, {nick}.</paragraph>' +
  '<story_step kind="set" effects="nick = &quot;Ace&quot;"/>' +
  '<story_step kind="jump" target="@end" label="Ash"/>';

const spies: Array<{ mockRestore: () => void }> = [];

afterEach(() => {
  while (spies.length > 0) spies.pop()?.mockRestore();
});

function makeDocs(config: Partial<NovelConfig> = {}): Map<string, Y.Doc> {
  const elements = new Y.Doc();
  elements.getArray('elements').insert(0, [novelElement(config), ...OTHER_ELEMENTS]);
  const chapter = new Y.Doc();
  applyXmlToYjsFragment(Y, chapter, chapter.getXmlFragment('prosemirror'), CHAPTER);
  return new Map([
    ['alice:novel:elements/', elements],
    ['alice:novel:ch1/', chapter],
    ['alice:novel:ch2/', new Y.Doc()],
  ]);
}

/** Serve `docs` as the Bun runtime's documents, and record activity. */
function seedBun(config: Partial<NovelConfig> = {}) {
  const docs = makeDocs(config);
  spies.push(
    spyOn(yjsService, 'getDocument').mockImplementation(((docId: string) => {
      const doc = docs.get(docId);
      return doc ? Promise.resolve({ doc }) : Promise.reject(new Error(`unexpected doc ${docId}`));
    }) as never)
  );
  const activity = spyOn(activityService, 'recordOrCoalesceEdit').mockResolvedValue(undefined);
  spies.push(activity);
  return { docs, activity };
}

interface StoredElement {
  id: string;
  type: string;
  version?: number;
  metadata?: Record<string, string>;
}

function storedElement(docs: Map<string, Y.Doc>, id = 'vn'): StoredElement | undefined {
  return docs
    .get('alice:novel:elements/')
    ?.getArray<StoredElement>('elements')
    .toArray()
    .find((e) => e.id === id);
}

const VARIABLES = [
  { name: 'charm', initial: 3 },
  { name: 'nick', initial: '' },
];

describe('tool registration', () => {
  it('offers updating only with write access', async () => {
    const names = (json: ToolJson) => json.result?.tools?.map((t) => t.name) ?? [];
    const read = names(await rpc('tools/list', {}, { permissions: READ }));
    expect(read).toContain('get_visual_novel');
    expect(read).not.toContain('update_visual_novel');
    expect(names(await rpc('tools/list', {}))).toContain('update_visual_novel');
  });

  it('refuses an update from a read-only grant, writing nothing', async () => {
    const { docs } = seedBun();
    const before = storedElement(docs);
    const json = await call('update_visual_novel', { title: 'x' }, { permissions: READ });
    expect(JSON.stringify(json)).toContain('ermission');
    expect(storedElement(docs)).toEqual(before);
  });
});

describe('get_visual_novel', () => {
  it('reads the chapters, links, endings and problems', async () => {
    seedBun({ chapters: ['ch1', 'ch2', 'gone'] });
    const json = await call('get_visual_novel', {}, { permissions: READ });
    const view = json.result?.structuredContent;
    expect(view).toMatchObject({
      elementId: 'vn',
      title: 'The Foundry',
      chapters: [
        { id: 'ch1', name: 'Bait', choices: 2, passages: [{ id: 'foundry', reachable: true }] },
        { id: 'ch2', name: 'Switch', words: 0 },
        { id: 'gone', missing: true },
      ],
      endings: expect.arrayContaining(['Ash']),
      speakers: [{ key: 'id:juno', name: 'Juno' }],
    });
    const issues = view?.issues as { code: string; chapterId: string }[];
    expect(issues.map((i) => `${i.code} ${i.chapterId}`)).toEqual(
      expect.arrayContaining(['unknownVariable ch1', 'emptyChapter ch2', 'missingChapter gone'])
    );
  });

  it('reads a novel that has only just been created', async () => {
    seedBun();
    const json = await call('get_visual_novel');
    expect(json.result?.structuredContent).toMatchObject({
      chapters: [],
      issues: [{ code: 'noChapters' }],
    });
  });

  it.each([
    ['ch1', 'not VISUAL_NOVEL'],
    ['nope', 'not found'],
    [' ', 'required'],
  ])('refuses element "%s"', async (elementId, message) => {
    seedBun();
    expect(errorOf(await call('get_visual_novel', { elementId }))).toContain(message);
  });

  it('reports a document that cannot be read as an error, not a missing chapter', async () => {
    const { docs } = seedBun({ chapters: ['ch1'] });
    docs.delete('alice:novel:ch1/');
    expect(errorOf(await call('get_visual_novel'))).toContain('could not read');
  });
});

describe('update_visual_novel', () => {
  it('stores the settings, keeps other metadata and records activity', async () => {
    const { docs, activity } = seedBun({ author: 'Ada' });
    const json = await call('update_visual_novel', {
      title: 'Bait & Switch',
      chapters: ['ch1'],
      variables: VARIABLES,
    });

    expect(json.result?.isError).toBeUndefined();
    expect(json.result?.structuredContent).toMatchObject({
      changed: expect.arrayContaining(['title', 'chapters', 'variables']),
      config: { title: 'Bait & Switch', author: 'Ada', chapters: ['ch1'] },
      issues: [{ code: 'brokenLink', detail: 'chapter:ch2' }],
    });
    const element = storedElement(docs);
    expect(element?.version).toBe(1);
    expect(element?.metadata?.color).toBe('red');
    expect(readNovelConfig(element?.metadata)).toMatchObject({ title: 'Bait & Switch' });
    expect(storedElement(docs, 'ch2')).toMatchObject(OTHER_ELEMENTS[1]);
    expect(activity.mock.calls[0]?.[1]).toMatchObject({
      entityId: 'vn',
      wordsDelta: 0,
      metadata: { source: 'mcp', format: 'visual-novel' },
    });
  });

  it('writes nothing when a variable name is invalid, and says why', async () => {
    const { docs, activity } = seedBun();
    const before = storedElement(docs);
    const json = await call('update_visual_novel', {
      title: 'New',
      variables: [{ name: 'my charm', initial: 1 }],
    });
    expect(errorOf(json)).toContain('my_charm');
    expect(storedElement(docs)).toEqual(before);
    expect(activity).not.toHaveBeenCalled();
  });

  it('keeps what others changed while the chapters were being read', async () => {
    const { docs } = seedBun({ chapters: ['ch1'] });
    const elements = docs.get('alice:novel:elements/')!.getArray('elements');
    const real = docs.get('alice:novel:ch1/')!;
    spies.push(
      spyOn(real, 'getXmlFragment').mockImplementationOnce(((name: string) => {
        elements.push([{ id: 'late', name: 'Late', type: 'ITEM' }]);
        return real.get(name, Y.XmlFragment);
      }) as never)
    );
    await call('update_visual_novel', { title: 'New' });
    expect(storedElement(docs, 'late')).toBeDefined();
  });

  it('refuses another type of element', async () => {
    seedBun();
    expect(errorOf(await call('update_visual_novel', { elementId: 'ch1', title: 'x' }))).toContain(
      'not VISUAL_NOVEL'
    );
  });
});

describe('making a novel with the other tools', () => {
  it('create_element makes one that both tools accept', async () => {
    const { docs } = seedBun();
    spies.push(spyOn(activityService, 'record').mockResolvedValue(undefined));
    const created = await call('create_element', { name: 'Mine', type: 'VISUAL_NOVEL' });
    const { id } = created.result?.structuredContent?.element as { id: string };
    expect(storedElement(docs, id)?.type).toBe('VISUAL_NOVEL');
    const updated = await call('update_visual_novel', { elementId: id, chapters: ['ch1'] });
    expect(updated.result?.structuredContent).toMatchObject({ config: { chapters: ['ch1'] } });
  });

  it('create_snapshot says a novel has nothing to save', async () => {
    seedBun();
    expect(errorOf(await call('create_snapshot', { elementId: 'vn', name: 'Before' }))).toContain(
      'visual novel'
    );
  });

  it('update_document_content keeps story blocks whole, and counts only their words', async () => {
    const { docs } = seedBun();
    const json = await call('update_document_content', { elementId: 'ch2', content: CHAPTER });
    // Well? / Where is it? / Move on. / The foundry / Smoke, {nick}.
    expect(json.result?.structuredContent).toMatchObject({ success: true, wordCount: 10 });

    const fragment = docs.get('alice:novel:ch2/')!.getXmlFragment('prosemirror');
    expect(serializeYjsFragmentToXml(Y, fragment)).toBe(CHAPTER);
    const read = await call('get_document_content', { elementId: 'ch2' });
    expect(JSON.stringify(read.result)).toContain('charm >= 3 and charm &lt; 9');
  });

  it('the example in the help text is a story without problems', async () => {
    seedBun();
    const example = /Example: (.*)$/m.exec(STORY_XML_HELP)?.[1];
    await call('update_document_content', { elementId: 'ch2', content: example });
    const json = await call('update_visual_novel', {
      chapters: ['ch2'],
      variables: [{ name: 'knows_foundry', type: 'flag' }],
    });
    expect(json.result?.structuredContent).toMatchObject({ issues: [] });
  });
});

describe('Markdown in place of a chapter', () => {
  const NOTES = '<heading level="2">Notes</heading><paragraph>Check the tide.</paragraph>';
  const story = { sectionIndex: 0 };
  const notes = { section: 'Notes' };

  /** Serve a chapter that ends in a section of plain notes. */
  function seedChapter() {
    const { docs, activity } = seedBun();
    const chapter = docs.get('alice:novel:ch1/')!;
    const fragment = chapter.getXmlFragment('prosemirror');
    applyXmlToYjsFragment(Y, chapter, fragment, CHAPTER + NOTES);
    return { activity, xml: () => serializeYjsFragmentToXml(Y, fragment) };
  }

  const editSection = (args: Record<string, unknown>) =>
    call('update_document_section', { elementId: 'ch1', format: 'markdown', ...args });

  it('is refused, or what was read as Markdown would come back without its story', async () => {
    const { activity, xml } = seedChapter();
    const read = await call('get_document_content', { elementId: 'ch1', format: 'markdown' });
    const content = read.result?.structuredContent?.content;
    expect(content).toContain('Where is it?');
    const answers = [
      await call('update_document_content', { elementId: 'ch1', format: 'markdown', content }),
      await editSection({ ...story, operation: 'replace', content }),
    ];
    for (const json of answers) expect(errorOf(json)).toContain('Read it as XML');
    expect(xml()).toBe(CHAPTER + NOTES);
    expect(activity).not.toHaveBeenCalled();
  });

  it('is welcome beside the story, and in a section without one', async () => {
    const { xml } = seedChapter();
    await editSection({ ...story, operation: 'append', content: 'The bell rings.' });
    await editSection({ ...notes, operation: 'replace_body', content: 'Check the *moon*.' });
    expect(xml()).toBe(
      `${CHAPTER}<paragraph>The bell rings.</paragraph>` +
        '<heading level="2">Notes</heading><paragraph>Check the <em>moon</em>.</paragraph>'
    );
  });

  it('does not keep a story from being removed on purpose', async () => {
    const { xml } = seedChapter();
    await editSection({ ...story, operation: 'delete' });
    expect(xml()).toBe(NOTES);
  });
});

describe('on Cloudflare Workers', () => {
  type DoFetch = (request: Request) => Promise<Response> | Response;

  function fakeNamespace(fetch: DoFetch): DurableObjectNamespace {
    return {
      idFromName: (name: string) => ({ toString: () => name }),
      get: () => ({ fetch: (request: Request) => Promise.resolve(fetch(request)) }),
    } as unknown as DurableObjectNamespace;
  }

  /** A Durable Object holding `docs`; `failing` documents cannot be read. */
  function fakeProjectObject(docs: Map<string, Y.Doc>, failing = false) {
    const written: string[] = [];
    const elements = () => docs.get('alice:novel:elements/')!.getArray<StoredElement>('elements');
    const fetch: DoFetch = async (request) => {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname === '/api/elements' && request.method === 'GET') {
        return Response.json({ elements: elements().toArray() });
      }
      const id = searchParams.get('documentId') ?? '';
      const doc = docs.get(id);
      if (pathname === '/api/document' && request.method === 'POST' && doc) {
        const { yUpdate } = (await request.json()) as { yUpdate: string };
        Y.applyUpdate(doc, Buffer.from(yUpdate, 'base64'));
        written.push(id);
        return Response.json({ success: true });
      }
      if (pathname === '/api/document-state' && doc && !failing) {
        return new Response(Y.encodeStateAsUpdate(doc));
      }
      return new Response('down', { status: 500 });
    };
    return { env: { YJS_PROJECTS: fakeNamespace(fetch) }, written };
  }

  it('reads the chapters from their Durable Object', async () => {
    const { env } = fakeProjectObject(makeDocs({ chapters: ['ch1'] }));
    const json = await call('get_visual_novel', {}, { env });
    expect(json.result?.structuredContent).toMatchObject({
      chapters: [{ id: 'ch1', choices: 2, passages: [{ id: 'foundry' }] }],
    });
  });

  it('stores the settings through the Durable Object', async () => {
    spies.push(spyOn(activityService, 'recordOrCoalesceEdit').mockResolvedValue(undefined));
    const docs = makeDocs();
    const { env, written } = fakeProjectObject(docs);
    await call('update_visual_novel', { chapters: ['ch1'] }, { env });
    expect(written).toEqual(['alice:novel:elements/']);
    const stored = docs.get('alice:novel:elements/')!.getArray<StoredElement>('elements').toArray();
    expect(stored.map((e) => e.id)).toEqual(['vn', 'ch1', 'ch2', 'juno']);
    expect(readNovelConfig(stored[0].metadata).chapters).toEqual(['ch1']);
  });

  it('refuses Markdown in place of a chapter', async () => {
    const { env } = fakeProjectObject(makeDocs());
    const args = { elementId: 'ch1', format: 'markdown', content: 'Well?' };
    const json = await call('update_document_content', args, { env });
    expect(errorOf(json)).toContain('Read it as XML');
  });

  it('writes nothing when a chapter cannot be read', async () => {
    const { env, written } = fakeProjectObject(makeDocs({ chapters: ['ch1'] }), true);
    const json = await call('update_visual_novel', { title: 'x' }, { env });
    expect(json.result?.structuredContent).toBeUndefined();
    expect(written).toEqual([]);
  });
});
