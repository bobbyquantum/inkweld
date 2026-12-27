/**
 * The MCP tools that change the project tree, while somebody else changes it
 * too: an agent sends several calls at once, and people go on working in the
 * app. (On Workers: yjs-do-wake-reattach.test.ts.)
 */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import * as Y from 'yjs';
import { type OrderedRow, readElementRows } from '@inkweld/project-library';
import '../src/mcp';
import { handleMcpRequest } from '../src/mcp/mcp.handler';
import { MCP_PROTOCOL_VERSION, META_KEYS } from '../src/mcp/mcp.types';
import { activityService } from '../src/services/activity.service';
import { yjsService } from '../src/services/yjs.service';

const grants = [
  {
    projectId: 'id-novel',
    username: 'alice',
    slug: 'novel',
    role: 'editor',
    permissions: ['read:elements', 'write:elements'],
  },
];

const template = {
  id: 'planet',
  name: 'Planet',
  icon: 'public',
  description: '',
  version: 1,
  tabs: [{ key: 'basic', label: 'Basic', fields: [{ key: 'orbit', label: 'Orbit' }] }],
};

const spies: Array<{ mockRestore: () => void }> = [];

afterEach(() => {
  while (spies.length) spies.pop()?.mockRestore();
});

function row(id: string, order: number, parentId: string | null = null) {
  const isFolder = id.startsWith('folder');
  return {
    id,
    name: id,
    type: isFolder ? 'FOLDER' : 'ITEM',
    parentId,
    level: parentId ? 1 : 0,
    order,
    expandable: isFolder,
    version: 0,
    metadata: {},
  };
}

/**
 * A project with two folders and four chapters. With `busy`, a person adds a
 * chapter whenever a tool waits for a document.
 */
function seedProject({ busy = false } = {}) {
  const docs = new Map<string, Y.Doc>();
  const docFor = (id: string) => {
    const doc = docs.get(id) ?? new Y.Doc();
    docs.set(id, doc);
    return doc;
  };
  const project = docFor('alice:novel:elements/');
  const elements = project.getArray<OrderedRow>('elements');
  elements.push([
    row('folder-1', 0),
    row('b', 1, 'folder-1'),
    row('a', 2, 'folder-1'),
    row('folder-2', 3),
    row('d', 4),
    row('c', 5),
  ] as unknown as OrderedRow[]);
  project.getArray('schemas').push([template]);

  const byPerson: string[] = [];
  spies.push(
    spyOn(yjsService, 'getDocument').mockImplementation(((docId: string) => {
      if (busy) {
        const name = `person-${byPerson.length}`;
        byPerson.push(name);
        elements.push([row(name, elements.length)] as unknown as OrderedRow[]);
      }
      return Promise.resolve({ doc: docFor(docId) });
    }) as never),
    spyOn(activityService, 'record').mockResolvedValue(undefined as never)
  );
  return {
    /** The tree as a client reads it, as `parent/name`, in its sequence. */
    paths: () => {
      const rows = readElementRows(elements) as unknown as ReturnType<typeof row>[];
      return rows.map((e) => (e.parentId ? `${e.parentId}/${e.name}` : e.name));
    },
    documents: () => [...docs.keys()],
    byPerson,
  };
}

async function call(name: string, args: Record<string, unknown>) {
  const mcpContext = { type: 'oauth', userId: 'u', username: 'alice', grants };
  const body = {
    jsonrpc: '2.0',
    method: 'tools/call',
    id: 1,
    params: {
      name,
      arguments: { project: 'alice/novel', ...args },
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
  const { result } = (await res.json()) as {
    result: { isError?: boolean; content: { text: string }[]; structuredContent?: unknown };
  };
  return {
    isError: result.isError ?? false,
    text: result.content[0].text,
    structured: result.structuredContent,
  };
}

describe('tree tools while others change the tree', () => {
  it('keeps every element that is created at once', async () => {
    const project = seedProject();
    const planets = ['Aldra', 'Brim', 'Corvane', 'Dustmote', 'Embra'];
    const chapters = ['One', 'Two', 'Three', 'Four', 'Five'];

    const answers = await Promise.all([
      ...planets.map((name) =>
        call('create_element', { name, type: 'WORLDBUILDING', schemaId: 'planet' })
      ),
      ...chapters.map((name) =>
        call('create_element', { name, type: 'ITEM', parentId: 'folder-2' })
      ),
    ]);

    expect(answers.filter((a) => a.isError)).toEqual([]);
    const paths = project.paths();
    expect(paths).toHaveLength(16);
    expect(paths).toEqual(
      expect.arrayContaining([...planets, ...chapters.map((name) => `folder-2/${name}`)])
    );
  });

  it('makes each of several different changes that are sent at once', async () => {
    const project = seedProject();

    await Promise.all([
      call('update_element', { elementId: 'folder-1', name: 'Book one' }),
      call('move_elements', { elementIds: ['d'], newParentId: 'folder-2' }),
      call('sort_elements', { parentId: 'folder-1', sortBy: 'name' }),
      call('delete_element', { elementId: 'c' }),
      call('create_element', { name: 'New', type: 'ITEM', parentId: 'folder-2' }),
    ]);

    expect(project.paths()).toEqual([
      'Book one',
      'folder-1/a',
      'folder-1/b',
      'folder-2',
      'folder-2/d',
      'folder-2/New',
    ]);
  });

  it.each([
    ['create_element', { name: 'New', type: 'ITEM' }],
    ['create_element', { name: 'New', type: 'WORLDBUILDING', schemaId: 'planet' }],
    ['update_element', { elementId: 'a', name: 'Renamed' }],
    ['delete_element', { elementId: 'c' }],
    ['move_elements', { elementIds: ['c'], newParentId: 'folder-2' }],
    ['reorder_element', { elementId: 'a', position: 0 }],
    ['sort_elements', { parentId: null, sortBy: 'name' }],
  ])('%s keeps what a person adds while it runs (%p)', async (tool, args) => {
    const project = seedProject({ busy: true });
    const before = project.paths();

    const { isError } = await call(tool, args);

    expect(isError).toBe(false);
    expect(project.byPerson).not.toEqual([]);
    const paths = project.paths();
    expect(paths).toEqual(expect.arrayContaining(project.byPerson));
    expect(paths).not.toEqual([...before, ...project.byPerson]);
  });

  it.each([
    ['update_element', { elementId: 'gone', name: 'x' }, 'element "gone" not found'],
    ['delete_element', { elementId: 'gone' }, 'element "gone" not found'],
    ['reorder_element', { elementId: 'gone', position: 0 }, 'element "gone" not found'],
    ['reorder_element', { elementId: 'a', afterElementId: 'c' }, '"c" is not a sibling of "a"'],
    ['move_elements', { elementIds: ['a'], newParentId: 'gone' }, 'parent "gone" not found'],
    ['move_elements', { elementIds: ['gone'], newParentId: null }, 'no elements moved. Errors: '],
    ['create_element', { name: 'x', type: 'ITEM', parentId: 'gone' }, 'element "gone" not found'],
    ['replace_all_elements', { elements: [] }, 'nothing was changed. The list is empty.'],
    ['update_element', { elementId: 'a', name: ' ' }, 'name cannot be empty'],
    ['move_elements', { elementIds: ['a'], parentId: 'folder-2' }, 'Missing: newParentId.'],
    ['sort_elements', { folderId: 'folder-1' }, "sort_elements doesn't know folderId."],
    ['sort_elements', { parentId: 'gone' }, 'parent "gone" not found'],
    ['sort_elements', { parentId: 'd' }, 'parent "d" is not a folder'],
    ['sort_elements', { sortBy: 'title' }, 'sortBy must be one of "name", "type"'],
  ])('%s changes nothing when it cannot be done (%p)', async (tool, args, reason) => {
    const project = seedProject();
    const before = project.paths();

    const { isError, text } = await call(tool, args);

    expect(isError).toBe(true);
    expect(text).toStartWith('Error: ');
    expect(text).toContain(reason);
    expect(project.paths()).toEqual(before);
  });

  it('sorts one folder from A to Z when a client sends every value as text', async () => {
    const project = seedProject();

    const { text, structured } = await call('sort_elements', {
      parentId: 'folder-1',
      descending: 'false',
      recursive: 'false',
    });

    expect(project.paths()).toEqual(['folder-1', 'folder-1/a', 'folder-1/b', 'folder-2', 'd', 'c']);
    expect(text).toBe(
      'Sorted "folder-1" by name, folders first. ' +
        'The order before was [{"parentId":"folder-1","elementIds":["b","a"]}].'
    );
    expect(structured).toMatchObject({ parentId: 'folder-1', recursive: false });
  });

  it('gives the order from before of every folder that a sort changed', async () => {
    const project = seedProject();
    const sortAll = () => call('sort_elements', { recursive: true });

    const { structured } = await sortAll();

    expect(project.paths()).toEqual(['folder-1', 'folder-1/a', 'folder-1/b', 'folder-2', 'c', 'd']);
    expect(structured).toMatchObject({
      previousOrder: [
        { parentId: null, elementIds: ['folder-1', 'folder-2', 'd', 'c'] },
        { parentId: 'folder-1', elementIds: ['b', 'a'] },
      ],
    });
    expect((await sortAll()).text).toBe(
      'Sorted the root level by name, folders first (recursive). It was in that order already.'
    );
  });

  it('writes no entry for an element whose parent does not exist', async () => {
    const project = seedProject();

    const { text } = await call('create_element', {
      name: 'Aldra',
      type: 'WORLDBUILDING',
      schemaId: 'planet',
      parentId: 'gone',
    });

    expect(text).toBe('Error: Parent element "gone" not found');
    expect(project.documents()).toEqual(['alice:novel:elements/']);
  });
});
