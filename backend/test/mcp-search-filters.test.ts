/**
 * The filters of the search tools take the names that people and agents use
 * ("CHARACTER" for the template "Character"), and one that names nothing is
 * refused: "Found 0" would tell the agent that Elara doesn't exist, and it
 * would write her a second time.
 */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import * as Y from 'yjs';
import '../src/mcp';
import { handleMcpRequest } from '../src/mcp/mcp.handler';
import { MCP_PROTOCOL_VERSION, META_KEYS } from '../src/mcp/mcp.types';
import { yjsService } from '../src/services/yjs.service';

const grants = [
  {
    projectId: 'id-novel',
    username: 'alice',
    slug: 'novel',
    role: 'viewer',
    permissions: ['read:elements', 'read:worldbuilding'],
  },
];

const template = (id: string, name: string) => ({ id, name, tabs: [] });
const schemas = [
  template('character-v1', 'Character'),
  template('wb-item-v1', 'Item'),
  template('ship-1', 'Ship'),
  template('ship-2', 'ship'),
];

function row(id: string, type: string, schemaId?: string) {
  return { id, name: id, type, schemaId, parentId: null, level: 0, order: 0, metadata: {} };
}

const elements = [
  row('Elara', 'WORLDBUILDING', 'character-v1'),
  row('Elara chapter', 'ITEM'),
  row('Elara lamp', 'WORLDBUILDING', 'wb-item-v1'),
  row('Elara barge', 'WORLDBUILDING', 'ship-1'),
  row('Elara yacht', 'WORLDBUILDING', 'ship-2'),
  row('Elara ghost', 'WORLDBUILDING', 'deleted-template'),
  row('Elara notes', 'WORLDBUILDING'),
  row('Elara book', 'FOLDER'),
];

const spies: Array<{ mockRestore: () => void }> = [];

function seedProject(parts: { schemas?: object[]; types?: object[]; trash?: object[] } = {}) {
  const docs = new Map<string, Y.Doc>();
  const docFor = (id: string) => {
    const doc = docs.get(id) ?? new Y.Doc();
    docs.set(id, doc);
    return doc;
  };
  const project = docFor('alice:novel:elements/');
  project.getArray('schemas').push(parts.schemas ?? schemas);
  project.getArray('elements').push(elements);
  project.getArray('customRelationshipTypes').push(
    parts.types ?? [
      {
        id: 'parent',
        name: 'Parent of',
        sourceEndpoint: { allowedSchemas: ['character-v1'] },
        targetEndpoint: { allowedSchemas: [] },
      },
      { id: 'friend', name: 'Friend' },
    ]
  );
  const link = (relationshipTypeId: string, targetElementId: string) => ({
    id: `${relationshipTypeId}-${targetElementId}`,
    sourceElementId: 'Elara',
    targetElementId,
    relationshipTypeId,
  });
  project
    .getArray('relationships')
    .push([link('parent', 'Elara lamp'), link('friend', 'Elara barge'), link('knows', 'gone')]);
  if (parts.trash) {
    project.getMap('trash').set('cast', {
      id: 'cast',
      trashedAt: '2026-01-01T00:00:00.000Z',
      elements: parts.trash,
      parentId: null,
      previousSiblingId: null,
      siblingIndex: 0,
    });
  }
  spies.push(
    spyOn(yjsService, 'getDocument').mockImplementation(((docId: string) =>
      Promise.resolve({ doc: docFor(docId) })) as never)
  );
}

async function call(name: string, args: Record<string, unknown>) {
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
  const mcpContext = { type: 'oauth', userId: 'u', username: 'alice', grants };
  const c = {
    req: { header: () => undefined, json: async () => body },
    get: (key: string) => (key === 'mcpContext' ? mcpContext : {}),
    json: (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status }),
  };
  const res = await handleMcpRequest(c as never);
  const { result } = (await res.json()) as {
    result: {
      isError?: boolean;
      content: { text: string }[];
      structuredContent?: Record<string, unknown>;
    };
  };
  return { ...result, text: result.content[0].text };
}

/** The names that a search finds, sorted. */
async function found(tool: string, args: Record<string, unknown>): Promise<string[]> {
  const { structuredContent, text } = await call(tool, { query: 'elara', ...args });
  const results = structuredContent?.results as { elementName: string }[] | undefined;
  if (!results) throw new Error(text);
  return results.map((r) => r.elementName).sort((a, b) => a.localeCompare(b));
}

describe('search filters', () => {
  afterEach(() => {
    spies.splice(0).forEach((s) => s.mockRestore());
  });

  it.each([
    [['CHARACTER'], ['Elara']],
    [['Character'], ['Elara']],
    [['character-v1'], ['Elara']],
    [[' ship '], ['Elara barge', 'Elara yacht']],
    [['deleted-template'], ['Elara ghost']],
    [
      ['character', 'Item'],
      ['Elara', 'Elara lamp'],
    ],
  ])('search_worldbuilding finds the entries of %p', async (schemaTypes, expected) => {
    seedProject();

    expect(await found('search_worldbuilding', { schemaTypes })).toEqual(expected);
  });

  it.each([
    [['CHARACTER'], ['Elara']],
    [
      ['folder', 'character-v1'],
      ['Elara', 'Elara book'],
    ],
    // A document and a thing: the results say which is which
    [['ITEM'], ['Elara chapter', 'Elara lamp']],
    [
      ['WORLDBUILDING'],
      ['Elara', 'Elara barge', 'Elara ghost', 'Elara lamp', 'Elara notes', 'Elara yacht'],
    ],
  ])('search_elements finds the elements of %p', async (types, expected) => {
    seedProject();

    expect(await found('search_elements', { types })).toEqual(expected);
  });

  it('gives the template with each entry', async () => {
    seedProject();
    const wanted = { elementId: 'Elara', schemaId: 'character-v1', schemaName: 'Character' };

    const byName = await call('search_elements', { query: 'elara', types: ['character', 'item'] });
    const inside = await call('search_worldbuilding', { query: 'elara' });

    expect(byName.structuredContent?.results).toContainEqual(expect.objectContaining(wanted));
    expect(JSON.parse(byName.text)).toEqual(byName.structuredContent);
    expect(inside.structuredContent?.results).toContainEqual(expect.objectContaining(wanted));
  });

  it.each(['*', '', ' '])('lists all of a kind for the query "%s"', async (query) => {
    seedProject();

    expect(await found('search_elements', { query, types: ['Ship'] })).toEqual([
      'Elara barge',
      'Elara yacht',
    ]);
    expect(await found('search_worldbuilding', { query, schemaTypes: ['Ship'] })).toEqual([
      'Elara barge',
      'Elara yacht',
    ]);
  });

  it('refuses a kind that the project does not have, and names those it has', async () => {
    seedProject();

    const villains = await call('search_worldbuilding', {
      query: 'elara',
      schemaTypes: ['Character', 'VILLAIN'],
    });
    const scenes = await call('search_elements', { query: 'elara', types: ['SCENE'] });

    expect(villains.isError).toBe(true);
    expect(villains.text).toBe(
      'Error: nothing was done. There is no template "VILLAIN" in this project. Available: ' +
        '"Character" (character-v1), "Item" (wb-item-v1), "Ship" (ship-1), "ship" (ship-2), ' +
        '"deleted-template" (deleted-template). See get_project_schemas.'
    );
    expect(scenes.isError).toBe(true);
    expect(scenes.text).toContain('There is no element type or template "SCENE" in this project.');
    expect(scenes.text).toContain('"ITEM" (ITEM)');
    expect(scenes.text).toContain('"Character" (character-v1)');
  });

  it('search_relationships takes the type by id or name', async () => {
    seedProject();
    const linked = async (relationshipType?: string) => {
      const { structuredContent } = await call('search_relationships', {
        elementId: 'Elara',
        relationshipType,
      });
      return (structuredContent?.relationships as Record<string, string>[]).map(
        (r) => `${r.relationshipType}: ${r.targetName}`
      );
    };

    expect(await linked()).toEqual([
      'Parent of: Elara lamp',
      'Friend: Elara barge',
      'knows: Unknown',
    ]);
    expect(await linked('PARENT OF')).toEqual(['Parent of: Elara lamp']);
    expect(await linked('friend')).toEqual(['Friend: Elara barge']);
    expect(await linked('knows')).toEqual(['knows: Unknown']);
  });

  it('says which linked element is in the Trash, and which is gone', async () => {
    seedProject({
      trash: [
        row('cast', 'FOLDER'),
        { ...row('gone', 'WORLDBUILDING', 'character-v1'), name: 'Theron', level: 1 },
      ],
    });
    const inTrash = { targetName: 'Theron', targetType: 'WORLDBUILDING', targetInTrash: true };

    const ofElara = await call('search_relationships', { elementId: 'Elara' });
    const ofTheron = await call('search_relationships', { elementId: 'gone' });
    const graph = await call('get_relationships_graph', { includeElementDetails: true });

    const [parent, friend, knows] = ofElara.structuredContent?.relationships as object[];
    expect(knows).toMatchObject({ sourceName: 'Elara', ...inTrash });
    expect([parent, friend, knows].filter((r) => 'targetInTrash' in r)).toEqual([knows]);
    expect(ofElara.text).not.toContain('sourceInTrash');
    expect(ofTheron.structuredContent?.relationships).toMatchObject([inTrash]);
    expect(graph.structuredContent?.nodes).toEqual([
      { id: 'Elara', name: 'Elara', type: 'WORLDBUILDING', schemaId: 'character-v1' },
      { id: 'Elara lamp', name: 'Elara lamp', type: 'WORLDBUILDING', schemaId: 'wb-item-v1' },
      { id: 'Elara barge', name: 'Elara barge', type: 'WORLDBUILDING', schemaId: 'ship-1' },
      {
        id: 'gone',
        name: 'Theron',
        type: 'WORLDBUILDING',
        schemaId: 'character-v1',
        inTrash: true,
      },
    ]);
  });

  it.each([
    ['Elara', 'source', 3],
    ['Elara', 'target', 0],
    ['Elara lamp', 'source', 0],
    ['Elara lamp', 'target', 1],
    ['Elara lamp', 'both', 1],
    ['Elara lamp', undefined, 1],
  ])('search_relationships of "%s" as %s: %d', async (elementId, direction, total) => {
    seedProject();

    const { structuredContent } = await call('search_relationships', { elementId, direction });

    expect(structuredContent).toMatchObject({ total });
  });

  it('search_relationships refuses an unknown type or element', async () => {
    seedProject();

    const type = await call('search_relationships', {
      elementId: 'Elara',
      relationshipType: 'parent-of',
    });
    const element = await call('search_relationships', { elementId: 'Mara' });
    const lonely = await call('search_relationships', { elementId: 'Elara yacht' });

    expect(type.isError).toBe(true);
    expect(type.text).toBe(
      'Error: nothing was done. There is no relationship type "parent-of" in this project. Available: ' +
        '"Parent of" (parent), "Friend" (friend), "knows" (knows). See get_relationships_graph.'
    );
    expect(element.isError).toBe(true);
    expect(element.text).toContain('There is no element "Mara" in this project.');
    expect(lonely.structuredContent).toMatchObject({ total: 0 });
  });

  it('get_relationships_graph lists the types and what they can link', async () => {
    seedProject();

    const { text, structuredContent } = await call('get_relationships_graph', {});
    const { adjacency, ...graph } = structuredContent as Record<string, unknown>;

    expect(graph.relationshipTypes).toEqual([
      { id: 'parent', name: 'Parent of', from: ['character-v1'], to: [] },
      { id: 'friend', name: 'Friend', from: [], to: [] },
    ]);
    expect(adjacency).toMatchObject({ gone: { outgoing: [], incoming: ['Elara'] } });
    expect(JSON.parse(text)).toEqual(graph);
  });

  it('says so when a project has none yet', async () => {
    seedProject({ schemas: [], types: [] });

    const graph = await call('get_relationships_graph', {});

    expect(graph.structuredContent?.relationshipTypes).toEqual([]);
  });
});
