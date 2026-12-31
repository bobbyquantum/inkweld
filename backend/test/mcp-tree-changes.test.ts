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
    /** Put `rows` at the end of the tree. */
    add: (...rows: object[]) => elements.push(rows as unknown as OrderedRow[]),
    /** Put a paragraph with `text` into the chapter `id`. */
    write: (id: string, text: string) => {
      const paragraph = new Y.XmlElement('paragraph');
      paragraph.push([new Y.XmlText(text)]);
      docFor(`alice:novel:${id}/`).getXmlFragment('prosemirror').push([paragraph]);
    },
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
    ['create_element', { name: 'x', type: 'ITEM', parentId: 'gone' }, 'parent "gone" not found'],
    ['create_element', { name: 'x', type: 'ITEM', parentId: 'a' }, 'parent "a" is not a folder'],
    ['reorder_element', { elementId: 'a', afterElementId: 'a' }, '"a" is not a sibling of "a"'],
    ['reorder_element', { elementId: 'a', position: -2 }, 'position must be 0 (first) or more'],
    ['reorder_element', { elementId: 'a', position: 0.5 }, 'position must be a whole number'],
    [
      'reorder_element',
      { elementId: 'a', afterElementId: '' },
      'either afterElementId or position',
    ],
    ['update_element', { elementId: 'folder-1', type: 'ITEM' }, '"folder-1" holds other elements'],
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

  it.each([
    [{}, ['c', 'Chapter 1', 'Chapter 2', 'Chapter 10', 'd']],
    [{ sortBy: 'type-then-name' }, ['c', 'Chapter 1', 'Chapter 2', 'Chapter 10', 'd']],
    [{ descending: true }, ['d', 'Chapter 10', 'Chapter 2', 'Chapter 1', 'c']],
  ])('sorts numbered chapters by their numbers (%p)', async (args, expected) => {
    const project = seedProject();
    project.add(row('Chapter 10', 6), row('Chapter 2', 7), row('Chapter 1', 8));

    await call('sort_elements', args);

    expect(project.paths().slice(-5)).toEqual(expected);
  });

  it('writes no entry for an element whose parent does not exist', async () => {
    const project = seedProject();

    const { text } = await call('create_element', {
      name: 'Aldra',
      type: 'WORLDBUILDING',
      schemaId: 'planet',
      parentId: 'gone',
    });

    expect(text).toBe('Error: parent "gone" not found');
    expect(project.documents()).toEqual(['alice:novel:elements/']);
  });
});

describe('the template of a new element', () => {
  it('has to be one of the project', async () => {
    const project = seedProject();

    const { isError, text } = await call('create_element', {
      name: 'Aldra',
      type: 'WORLDBUILDING',
      schemaId: 'planet-v1',
    });

    expect(isError).toBe(true);
    expect(text).toBe(
      'Error: no template "planet-v1" in this project. Available: "Planet" (planet). ' +
        'See get_project_schemas.'
    );
    expect(project.paths()).not.toContain('Aldra');
    expect(project.documents()).toEqual(['alice:novel:elements/']);
  });

  it('can be given by its name, and does not have to be given', async () => {
    seedProject();

    const planet = await call('create_element', {
      name: 'Aldra',
      type: 'WORLDBUILDING',
      schemaId: 'PLANET',
    });
    const plain = await call('create_element', { name: 'Notes', type: 'WORLDBUILDING' });

    expect(planet.structured).toMatchObject({ element: { name: 'Aldra', schemaId: 'planet' } });
    expect(plain.isError).toBe(false);
  });
});

describe('reorder_element', () => {
  it.each([
    ['d', { position: 0 }, 'd folder-1 folder-2 c', 0, 'the first one'],
    ['folder-1', { position: 1 }, 'folder-2 folder-1 d c', 1, 'after "folder-2"'],
    ['folder-1', { position: 2 }, 'folder-2 d folder-1 c', 2, 'after "d"'],
    ['folder-1', { position: 3 }, 'folder-2 d c folder-1', 3, 'after "c"'],
    ['folder-1', { position: 9 }, 'folder-2 d c folder-1', 3, 'after "c"'],
    ['folder-1', { position: -1 }, 'folder-2 d c folder-1', 3, 'after "c"'],
    ['folder-2', { position: 2 }, 'folder-1 d folder-2 c', 2, 'after "d"'],
    ['c', { position: 1 }, 'folder-1 c folder-2 d', 1, 'after "folder-1"'],
    ['d', { position: 2 }, 'folder-1 folder-2 d c', 2, 'after "folder-2"'],
    ['folder-1', { afterElementId: 'd' }, 'folder-2 d folder-1 c', 2, 'after "d"'],
    [
      'c',
      { afterElementId: 'folder-1', position: 0 },
      'folder-1 c folder-2 d',
      1,
      'after "folder-1"',
    ],
  ])(
    'puts %s at the place it is asked to (%p): %s',
    async (elementId, place, order, position, where) => {
      const project = seedProject();

      const { text, structured } = await call('reorder_element', { elementId, ...place });

      const paths = project.paths();
      expect(paths.filter((path) => !path.includes('/')).join(' ')).toBe(order);
      // With what is in it
      const folder = paths.indexOf('folder-1');
      expect(paths.slice(folder, folder + 3)).toEqual(['folder-1', 'folder-1/b', 'folder-1/a']);
      expect(text).toBe(
        `Reordered element "${elementId}": it is at position ${position} now, ${where}`
      );
      expect(structured).toMatchObject({ elementId, position });
    }
  );

  it('leaves an only child where it is', async () => {
    const project = seedProject();
    await call('move_elements', { elementIds: ['d'], newParentId: 'folder-2' });

    const { structured } = await call('reorder_element', { elementId: 'd', position: 3 });

    expect(structured).toMatchObject({ position: 0, afterElementId: null });
    expect(project.paths()).toContain('folder-2/d');
  });
});

describe('elements in a chapter', () => {
  const advice = 'create a folder, and move "a" and the others into it.';

  it('are not created there, and the agent hears how to group them', async () => {
    const project = seedProject();

    const answers = [
      await call('create_element', { name: 'Scene', type: 'ITEM', parentId: 'a' }),
      await call('create_element', {
        name: 'Aldra',
        type: 'WORLDBUILDING',
        schemaId: 'planet',
        parentId: 'a',
      }),
      await call('move_elements', { elementIds: ['c'], newParentId: 'a' }),
      await call('replace_all_elements', {
        elements: [
          { id: 'a', name: 'a', type: 'ITEM', level: 0 },
          { id: 'c', name: 'c', type: 'ITEM', level: 1 },
        ],
      }),
    ];

    for (const { isError, text } of answers) {
      expect(isError).toBe(true);
      expect(text).toContain('is not a folder');
      expect(text).toContain(advice);
    }
    expect(project.paths()).toHaveLength(6);
    expect(project.documents()).toEqual(['alice:novel:elements/']);
  });

  it('may stay there in a new tree when an earlier version put them there', async () => {
    const project = seedProject();
    project.add(row('scene', 6, 'c'));

    const { isError } = await call('replace_all_elements', {
      elements: [
        { id: 'c', name: 'The Ferry', type: 'ITEM', level: 0 },
        { id: 'scene', name: 'The Crossing', type: 'ITEM', level: 1 },
      ],
    });

    expect(isError).toBe(false);
    expect(project.paths()).toEqual(['The Ferry', 'c/The Crossing']);
  });

  it('are created at the root level when a client sends an empty parent', async () => {
    const project = seedProject();

    await call('create_element', { name: 'New', type: 'ITEM', parentId: '' });

    expect(project.paths().at(-1)).toBe('New');
  });
});

describe('the type of an element', () => {
  const inTree = (changed: { id: string; type: string; level?: number }) => ({
    elements: [{ level: 0, ...changed, name: changed.id }],
  });

  it('stays when the new one would hide a text, a sheet or a drawing', async () => {
    const project = seedProject();
    project.write('a', 'The ferry was late.');
    project.add({ ...row('mara', 6), type: 'WORLDBUILDING' }, { ...row('map', 7), type: 'CANVAS' });
    const before = project.paths();

    const folder = await call('update_element', { elementId: 'a', type: 'FOLDER' });
    const others = [
      await call('update_element', { elementId: 'a', name: 'Mara', type: 'WORLDBUILDING' }),
      await call('update_element', { elementId: 'mara', type: 'ITEM' }),
      await call('update_element', { elementId: 'map', type: 'FOLDER' }),
      await call('replace_all_elements', inTree({ id: 'a', type: 'FOLDER' })),
      await call('replace_all_elements', inTree({ id: 'map', type: 'TIMELINE' })),
    ];

    expect(folder.text).toBe(
      'Error: nothing was changed. "a" (ITEM) cannot become a FOLDER: the app, the published ' +
        'book and backups would leave out what it holds. Only folders hold other elements: ' +
        'create a folder, and move "a" and the others into it.'
    );
    for (const { isError, text } of others) {
      expect(isError).toBe(true);
      expect(text).toContain('would leave out what it holds');
    }
    expect(project.paths()).toEqual(before);
  });

  it('can change while there is nothing to hide', async () => {
    const project = seedProject();
    project.write('a', '');
    project.write('b', 'Whoever renames a chapter may say what it is.');

    const answers = [
      await call('update_element', { elementId: 'a', type: 'FOLDER' }),
      await call('update_element', { elementId: 'b', name: 'Part', type: 'ITEM' }),
      await call('update_element', { elementId: 'folder-2', type: 'ITEM' }),
      await call('move_elements', { elementIds: ['c'], newParentId: 'a' }),
      // A folder that is emptied in the same change
      await call('replace_all_elements', inTree({ id: 'folder-1', type: 'ITEM' })),
    ];

    expect(answers.filter((a) => a.isError)).toEqual([]);
    expect(project.paths()).toEqual(['folder-1']);
  });
});
