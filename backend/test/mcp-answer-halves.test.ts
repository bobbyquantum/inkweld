/**
 * An answer has two halves: a text and `structuredContent`. Some clients pass
 * on only the text to the agent, others only the structured half, so whatever
 * a reading tool found has to stand in both.
 */
import { afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import * as Y from 'yjs';
import { writeCanvasEdit } from '@inkweld/canvas';
import '../src/mcp';
import { handleMcpRequest } from '../src/mcp/mcp.handler';
import { MCP_PERMISSIONS } from '../src/mcp/mcp-permissions';
import { MCP_PROTOCOL_VERSION, META_KEYS, type McpTool } from '../src/mcp/mcp.types';
import { registerCanvasRenderAssets } from '../src/services/canvas-render/assets';
import { fileCanvasRenderAssets } from '../src/services/canvas-render/assets.file';
import { commentService } from '../src/services/comment.service';
import { FileStorageService } from '../src/services/file-storage.service';
import { imageGenerationService } from '../src/services/image-generation.service';
import { imageProfileService } from '../src/services/image-profile.service';
import { projectService } from '../src/services/project.service';
import { yjsService } from '../src/services/yjs.service';

const grants = [
  {
    projectId: 'id-novel',
    username: 'alice',
    slug: 'novel',
    role: 'owner',
    permissions: Object.values(MCP_PERMISSIONS),
  },
];

interface Answer {
  isError?: boolean;
  content: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
}

async function rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
  const _meta = {
    [META_KEYS.protocolVersion]: MCP_PROTOCOL_VERSION,
    [META_KEYS.clientInfo]: { name: 'test', version: '1.0.0' },
    [META_KEYS.clientCapabilities]: {},
  };
  const body = { jsonrpc: '2.0', method, id: 1, params: { ...params, _meta } };
  const mcpContext = { type: 'oauth', userId: 'u', username: 'alice', grants };
  const c = {
    req: { header: () => undefined, json: async () => body },
    get: (key: string) => (key === 'mcpContext' ? mcpContext : {}),
    json: (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status }),
  };
  const res = await handleMcpRequest(c as never);
  const { result } = (await res.json()) as { result: T };
  return result;
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const answer = await rpc<Answer>('tools/call', {
    name,
    arguments: name === 'list_projects' ? args : { project: 'alice/novel', ...args },
  });
  const text = answer.content.map((part) => part.text ?? '').join('\n');
  return { ...answer, text };
}

const row = (id: string, name: string, type: string, level = 0, schemaId?: string) => ({
  ...{ id, name, type, level, schemaId },
  ...{ parentId: null, order: 0, metadata: {} },
});

const elements = [
  row('part-1', 'Part One', 'FOLDER'),
  row('chapter-1', 'The harbour', 'ITEM', 1),
  row('loose-1', 'Loose ends', 'ITEM', 2),
  row('chapter-2', 'The lamp', 'ITEM', 1),
  row('mara', 'Mara', 'WORLDBUILDING', 0, 'character-v1'),
  row('theron', 'Theron', 'WORLDBUILDING', 0, 'character-v1'),
  row('map', 'Map of the coast', 'CANVAS'),
];

const spies: Array<{ mockRestore: () => void }> = [];

function paragraph(name: string, text: string, attributes: Record<string, unknown> = {}) {
  const element = new Y.XmlElement<Record<string, unknown>>(name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  element.insert(0, [new Y.XmlText(text)]);
  return element;
}

/** A project with something for every reading tool to find. */
function seedProject() {
  const docs = new Map<string, Y.Doc>();
  const docFor = (id: string) => {
    const doc = docs.get(id) ?? new Y.Doc();
    docs.set(id, doc);
    return doc;
  };
  const elementDoc = (id: string) => docFor(`alice:novel:${id}/`);
  const project = elementDoc('elements');
  const lists: Record<string, object[]> = {
    elements,
    schemas: [
      {
        id: 'character-v1',
        name: 'Character',
        tabs: [{ key: 'basics', label: 'Basics', fields: [{ key: 'fear', label: 'Fear' }] }],
      },
    ],
    customRelationshipTypes: [{ id: 'rival', name: 'Rival of' }],
    relationships: [
      {
        ...{ id: 'link-1', sourceElementId: 'mara', targetElementId: 'theron' },
        ...{ relationshipTypeId: 'rival', note: 'Since the storm' },
      },
    ],
    customTags: [{ id: 'tag-1', name: 'Coastal', icon: 'waves', color: '#0077aa' }],
    elementTags: [{ id: 'mark-1', elementId: 'mara', tagId: 'tag-1' }],
    publishPlans: [{ id: 'plan-1', name: 'For the beta readers', format: 'EPUB', items: [] }],
    generators: [
      {
        ...{ id: 'names', name: 'Harbour names', icon: 'casino', category: 'names' },
        ...{ template: '#origin#', rules: [{ key: 'origin', entries: [{ text: 'Saltreach' }] }] },
      },
    ],
    timeSystems: [
      {
        ...{ id: 'tides', name: 'Tide count', isBuiltIn: false },
        ...{ unitLabels: ['Year', 'Tide'], subdivisions: [700] },
        ...{ format: '{u0}-{u1}', parseSeparator: '-' },
      },
    ],
  };
  for (const [name, rows] of Object.entries(lists)) project.getArray(name).push(rows);
  project.getMap('projectMeta').set('pinnedElementIds', JSON.stringify(['chapter-2']));
  writeCanvasEdit(Y, project, 'map', {
    layers: [{ id: 'l1', name: 'Coast', visible: true, locked: false, opacity: 1, order: 0 }],
    frames: [
      {
        ...{ id: 'page', name: 'Whole coast', kind: 'canvas', visible: true },
        ...{ x: 0, y: 0, width: 400, height: 300 },
      },
    ],
  });

  elementDoc('chapter-1')
    .getXmlFragment('prosemirror')
    .insert(0, [
      paragraph('heading', 'Low water', { level: 2 }),
      paragraph('paragraph', 'Nobody lit the lamp.'),
    ]);
  const sheet = elementDoc('mara');
  sheet.getMap('worldbuilding').set('schemaId', 'character-v1');
  sheet.getMap('worldbuilding').set('fear', 'An unlit "lamp"');
  sheet.getMap('identity').set('description', 'Keeper of the lamp');

  spies.push(
    spyOn(yjsService, 'getDocument').mockImplementation(((docId: string) =>
      Promise.resolve({ doc: docFor(docId) })) as never),
    spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({
      title: 'The Lamp',
      description: 'A novel of the coast',
      coverImage: 'cover.jpg',
    } as never)
  );
  return { sheet, project };
}

const thread = {
  ...{ id: 'thread-1', documentId: 'alice:novel:chapter-1', projectId: 'id-novel' },
  ...{ authorId: 'u2', authorName: 'Robin', authorUsername: 'robin' },
  ...{ resolved: false, resolvedBy: null, resolvedAt: null },
  ...{ createdAt: 1_700_000_000_000, updatedAt: 1_700_000_100_000 },
  messages: [
    {
      ...{ id: 'message-1', threadId: 'thread-1', text: 'Too dark?' },
      ...{ authorId: 'u2', authorName: 'Robin', authorUsername: 'robin' },
      ...{ createdAt: 1_700_000_000_000, editedAt: null },
    },
  ],
};

const profile = {
  ...{ id: 'profile-1', name: 'Quick sketches', description: 'Cheap and fast' },
  ...{ provider: 'openai', modelId: 'some-model', enabled: true, sortOrder: 0 },
  ...{ supportsImageInput: false, supportsCustomResolutions: false },
  ...{ supportedSizes: ['1024x1024'], defaultSize: '1024x1024' },
};

/** Media files, more than one screen of them, that all hold `contents`. */
function seedMedia(contents: string) {
  const files = Array.from({ length: 30 }, (_, i) => ({
    filename: `sketch-${i}.png`,
    size: 1000 + i,
    mimeType: 'image/png',
    uploadedAt: new Date(Date.UTC(2026, 0, i + 1)),
  }));
  const storage = FileStorageService.prototype;
  spies.push(
    spyOn(storage, 'listProjectFiles').mockResolvedValue(files),
    spyOn(storage, 'projectFileExists').mockResolvedValue(true),
    spyOn(storage, 'readProjectFile').mockResolvedValue(Buffer.from(contents) as never)
  );
}

/** Every text and number in an answer, with the name of its property. */
function valuesIn(part: unknown, name = ''): [string, string][] {
  if (typeof part === 'string' || typeof part === 'number') return [[name, String(part)]];
  if (typeof part !== 'object' || part === null) return [];
  return Object.entries(part).flatMap(([key, value]) => valuesIn(value, key));
}

/** What the structured half of an answer says and its text doesn't. */
function missingFromText(
  answer: { text: string; structuredContent?: object },
  leftOut: string[]
): string[] {
  return valuesIn(answer.structuredContent)
    .filter(([name, value]) => {
      const inJson = JSON.stringify(value).slice(1, -1);
      return (
        !leftOut.includes(name) && !answer.text.includes(value) && !answer.text.includes(inJson)
      );
    })
    .map(([name, value]) => `${name}: ${value}`);
}

afterEach(() => {
  spies.splice(0).forEach((s) => s.mockRestore());
});

describe('both halves of an answer', () => {
  const CALLS: Record<string, Record<string, unknown>> = {
    get_canvas: { elementId: 'map' },
    get_document_content: { elementId: 'chapter-1' },
    get_document_outline: { elementId: 'chapter-1' },
    get_element_full: { elementId: 'mara' },
    get_media_content: { mediaUrl: 'media://sketch-1.png' },
    get_project_metadata: {},
    get_project_schemas: {},
    get_project_tree: {},
    get_publish_plans: {},
    get_relationships_graph: { includeElementDetails: true },
    get_visual_novel: { elementId: 'lamp-novel' },
    list_comments: { elementId: 'chapter-1' },
    list_generators: {},
    list_image_profiles: {},
    list_project_media: {},
    list_projects: {},
    list_tags: {},
    list_time_systems: {},
    render_canvas: { elementId: 'map' },
    roll_generator: { generatorId: 'names', count: 2 },
    search_elements: { query: 'mar' },
    search_relationships: { elementId: 'mara' },
    search_worldbuilding: { query: 'lamp', includeFullContent: true },
  };

  /** Properties that the text shows in another way, or that only repeat the question. */
  const LEFT_OUT: Record<string, string[]> = {
    get_document_content: ['elementId', 'elementName', 'format'],
    get_project_tree: ['level', 'order'],
    roll_generator: ['requested'],
  };

  beforeAll(() => {
    registerCanvasRenderAssets(fileCanvasRenderAssets);
  });

  it('are compared for every tool that reads', async () => {
    const { tools } = await rpc<{ tools: McpTool[] }>('tools/list', {});
    const reading = tools.filter((tool) => tool.annotations?.readOnlyHint).map((tool) => tool.name);

    expect(Object.keys(CALLS)).toEqual(reading.sort((a, b) => a.localeCompare(b)));
  });

  it.each(Object.entries(CALLS))('%s says everything in the text', async (name, args) => {
    const { project } = seedProject();
    const config = { title: 'Keeper', author: 'Robin', chapters: ['chapter-1'] };
    project.getArray('elements').push([
      {
        ...row('lamp-novel', 'The keeper', 'VISUAL_NOVEL'),
        metadata: { visualNovelConfig: JSON.stringify(config) },
      },
    ]);
    seedMedia('a picture');
    spies.push(
      spyOn(commentService, 'listByDocumentId').mockResolvedValue([thread] as never),
      spyOn(imageGenerationService, 'getStatus').mockResolvedValue({
        available: true,
        providers: [{ type: 'openai', name: 'OpenAI', enabled: true, available: true, models: [] }],
      }),
      spyOn(imageProfileService, 'listEnabled').mockResolvedValue([profile] as never)
    );

    const answer = await call(name, args);

    expect(answer.isError ? answer.text : '').toBe('');
    expect(answer.text).not.toBe('');
    expect(valuesIn(answer.structuredContent)).not.toEqual([]);
    expect(missingFromText(answer, LEFT_OUT[name] ?? [])).toEqual([]);
  });
});

describe('get_project_tree', () => {
  const treeText = async (args: Record<string, unknown>) =>
    (await call('get_project_tree', args)).text.split('\n\n').slice(0, -1);

  it('shows what is below a chapter, as the app does', async () => {
    seedProject();

    expect(await treeText({})).toEqual([
      'Project tree (7 elements total):',
      `├── Part One (FOLDER, part-1)
│   ├── The harbour (ITEM, chapter-1)
│   │   └── Loose ends (ITEM, loose-1)
│   └── The lamp (ITEM, chapter-2)
├── Mara (WORLDBUILDING, mara)
├── Theron (WORLDBUILDING, theron)
└── Map of the coast (CANVAS, map)`,
    ]);
  });

  it('shows only the part and the levels that were asked for, in both halves', async () => {
    seedProject();

    const { text, structuredContent } = await call('get_project_tree', {
      ...{ parentId: 'part-1', maxDepth: 0 },
    });

    expect(text).toStartWith(
      `Elements in "Part One" (3 of 7 in the project):

├── The harbour (ITEM, chapter-1) [1 inside, not shown]
└── The lamp (ITEM, chapter-2)
`
    );
    expect(structuredContent?.tree).toEqual([
      expect.objectContaining({ id: 'chapter-1', children: [], childCount: 1 }),
      expect.objectContaining({ id: 'chapter-2', children: [] }),
    ]);
    expect(await treeText({ parentId: 'chapter-2' })).toEqual([
      'Elements in "The lamp" (0 of 7 in the project):',
      '(empty)',
    ]);
  });

  it('says so when there is no such element', async () => {
    seedProject();

    const { isError, text } = await call('get_project_tree', { parentId: 'Part One' });

    expect(isError).toBe(true);
    expect(text).toContain('There is no element "Part One" in this project.');
  });
});

describe('a picture that is stored inside an entry', () => {
  const picture = `data:image/png;base64,${'Lamp'.repeat(50_000)}`;

  it('is named, not written out', async () => {
    seedProject().sheet.getMap('identity').set('image', picture);

    const { text } = await call('get_element_full', { elementId: 'mara' });

    expect(text).toContain('"image": "[picture stored inside the entry, image/png, 147 KB]"');
    expect(text.length).toBeLessThan(5000);
  });

  it('is not found by its letters', async () => {
    seedProject().sheet.getMap('identity').set('image', picture);

    const byLetters = await call('search_worldbuilding', { query: 'pLampL' });
    const byText = await call('search_worldbuilding', {
      query: 'keeper',
      includeFullContent: true,
    });

    expect(byLetters.structuredContent).toEqual({ total: 0, results: [] });
    expect(byText.structuredContent).toMatchObject({ total: 1 });
    expect(byText.text.length).toBeLessThan(5000);
  });
});

describe('get_media_content', () => {
  it('gives the text of a file in both halves', async () => {
    seedMedia('The lamp is lit at nine.');

    const { text, structuredContent } = await call('get_media_content', { filename: 'notes.txt' });

    expect(text).toBe('The lamp is lit at nine.');
    expect(structuredContent).toMatchObject({ mode: 'text', content: text });
  });

  it('says where the bytes of any other file are', async () => {
    seedMedia('The lamp');

    const { text, structuredContent } = await call('get_media_content', { filename: 'lamp.bin' });

    expect(text).toContain('Its base64 data is only in the structured part of this answer');
    expect(structuredContent).toMatchObject({ mode: 'base64', base64: 'VGhlIGxhbXA=' });
  });
});
