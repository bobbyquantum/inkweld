/**
 * `create_relationship` makes what the app shows: a link of one of the
 * project's relationship types between two of its elements, as the app's Add
 * relationship window would.
 */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import * as Y from 'yjs';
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
    permissions: ['write:worldbuilding'],
  },
];

const types = [
  {
    id: 'friend',
    name: 'Friend',
    sourceEndpoint: { allowedSchemas: [] },
    targetEndpoint: { allowedSchemas: [], maxCount: null },
  },
  {
    id: 'parent',
    name: 'Parent of',
    sourceEndpoint: { allowedSchemas: ['character'] },
    targetEndpoint: { allowedSchemas: ['character'], maxCount: 2 },
  },
  // As an older version stored them
  { id: 'near', name: 'Near' },
  { id: 'near-2', name: 'near' },
];

function element(id: string, schemaId?: string) {
  const type = schemaId ? 'WORLDBUILDING' : 'ITEM';
  return { id, name: id, type, schemaId, parentId: null, level: 0, order: 0, metadata: {} };
}

const spies: Array<{ mockRestore: () => void }> = [];

function seedProject(relationshipTypes: object[] = types) {
  const doc = new Y.Doc();
  doc
    .getArray('elements')
    .push([
      ...['mara', 'elara', 'ivo', 'bo'].map((id) => element(id, 'character')),
      element('harbour', 'location'),
      element('chapter'),
    ]);
  doc.getArray('customRelationshipTypes').push(relationshipTypes);
  spies.push(
    spyOn(yjsService, 'getDocument').mockImplementation((() => Promise.resolve({ doc })) as never),
    spyOn(activityService, 'record').mockResolvedValue(undefined as never)
  );
  return {
    /** The links, as `source type target`. */
    links: () =>
      (doc.getArray('relationships').toJSON() as Array<Record<string, string>>).map(
        (r) => `${r.sourceElementId} ${r.relationshipTypeId} ${r.targetElementId}`
      ),
  };
}

async function link(sourceId: string, type: string, targetId: string, details?: string) {
  const body = {
    jsonrpc: '2.0',
    method: 'tools/call',
    id: 1,
    params: {
      name: 'create_relationship',
      arguments: { project: 'alice/novel', sourceId, targetId, type, details },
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
      structuredContent?: { relationship: { id: string; note?: string }; alreadyExisted?: boolean };
    };
  };
  return { ...result, text: result.content[0].text };
}

describe('create_relationship', () => {
  afterEach(() => {
    spies.splice(0).forEach((s) => s.mockRestore());
  });

  it('links two elements with a type of the project, given by its id or its name', async () => {
    const project = seedProject();

    const byId = await link('mara', 'friend', 'elara', 'Since the flood');
    const byName = await link('mara', 'parent of', 'ivo');
    await link('chapter', 'Friend', 'harbour');

    const created = byId.structuredContent?.relationship;
    expect(created?.note).toBe('Since the flood');
    // delete_relationship needs the ID
    expect(byId.text).toBe(
      `Created "Friend" relationship from mara to elara with ID ${created?.id}`
    );
    expect(byName.isError).toBeUndefined();
    expect(project.links()).toEqual([
      'mara friend elara',
      'mara parent ivo',
      'chapter friend harbour',
    ]);
  });

  it.each([
    [
      'mara',
      'knows',
      'elara',
      'no relationship type "knows" in this project. Available: "Friend" (friend), ' +
        '"Parent of" (parent), "Near" (near), "near" (near-2). See get_relationships_graph.',
    ],
    ['mara', 'NEAR', 'elara', 'more than one relationship type is named "NEAR"'],
    ['mara', 'friend', 'Elara', 'element "Elara" not found'],
    ['gone', 'friend', 'elara', 'element "gone" not found'],
    ['mara', 'friend', 'mara', 'an element cannot be related to itself'],
    [
      'harbour',
      'parent',
      'mara',
      '"Parent of" relationships can only start from: character. "harbour" is location',
    ],
    [
      'mara',
      'parent',
      'chapter',
      '"Parent of" relationships can only point to: character. "chapter" is ITEM',
    ],
  ])('refuses %s %s %s', async (source, type, target, reason) => {
    const project = seedProject();

    const { isError, text } = await link(source, type, target);

    expect(isError).toBe(true);
    expect(text).toStartWith(`Error: ${reason}`);
    expect(project.links()).toEqual([]);
  });

  it('makes no second link of the same kind, and no more than the type allows', async () => {
    const project = seedProject();
    const first = await link('mara', 'parent', 'ivo');
    await link('elara', 'parent', 'ivo');

    const again = await link('mara', 'parent', 'ivo', 'Adopted');
    const third = await link('bo', 'parent', 'ivo');

    expect(again.structuredContent).toMatchObject({
      alreadyExisted: true,
      relationship: { id: first.structuredContent?.relationship.id },
    });
    expect(third.text).toBe(
      'Error: "ivo" already has the most "Parent of" relationships allowed (2)'
    );
    expect(project.links()).toEqual(['mara parent ivo', 'elara parent ivo']);
  });

  it('says so when the project has no relationship types', async () => {
    seedProject([]);

    const { text } = await link('mara', 'friend', 'elara');

    expect(text).toContain('This project has no relationship types yet.');
  });
});
