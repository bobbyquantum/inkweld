/**
 * An assistant and a device without a connection change the same generator,
 * calendar, template, tag, ... The project then holds two copies of its row
 * (see `rows.ts` in `@inkweld/project-library`). The tools must read what both
 * changed, store it as one row, and note their own changes, so that these last
 * when the device is back.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import * as Y from 'yjs';
import { joinRows, readRows, writeRows } from '@inkweld/project-library';
import { yjsService } from '../src/services/yjs.service';
import '../src/mcp';
import { handleMcpRequest } from '../src/mcp/mcp.handler';
import { MCP_PROTOCOL_VERSION, META_KEYS } from '../src/mcp/mcp.types';

const PERMISSIONS = [
  'read:project',
  'read:elements',
  'write:elements',
  'read:schemas',
  'write:schemas',
  'read:worldbuilding',
  'write:worldbuilding',
];

interface Row {
  id: string;
  [field: string]: unknown;
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<string> {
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
  const mcpContext = {
    type: 'oauth',
    userId: 'u',
    username: 'alice',
    grants: [
      {
        projectId: 'id-novel',
        username: 'alice',
        slug: 'novel',
        role: 'editor',
        permissions: PERMISSIONS,
      },
    ],
  };
  const c = {
    req: { header: () => undefined, json: async () => body },
    get: (key: string) => (key === 'mcpContext' ? mcpContext : {}),
    json: (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status }),
  };
  const response = (await (await handleMcpRequest(c as never)).json()) as {
    result?: { content?: { text: string }[]; isError?: boolean };
    error?: { message: string };
  };
  const text = response.result?.content?.[0]?.text ?? '';
  const refused = response.error?.message ?? (response.result?.isError ? text : undefined);
  expect([name, refused]).toEqual([name, undefined]);
  // How a row says what was changed in it is nobody's business.
  expect(text).not.toContain('"changed"');
  return text;
}

const generator = {
  id: 'names',
  name: 'Dwarven names',
  icon: 'casino',
  description: '',
  category: 'names',
  template: '#first#',
  rules: [{ key: 'first', entries: [{ text: 'Brom' }, { text: 'Dagna' }] }],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const field = (key: string) => ({ key, label: key, type: 'text' });

const character = {
  id: 'character',
  name: 'Character',
  icon: 'person',
  description: '',
  version: 1,
  isBuiltIn: false,
  tabs: [{ key: 'basics', label: 'Basics', order: 0, fields: [field('age')] }],
};

const relationshipType = {
  id: 'rival',
  name: 'Rival',
  inverseLabel: 'Rival of',
  category: 'social',
  isBuiltIn: false,
  showInverse: true,
  sourceEndpoint: { allowedSchemas: [] },
  targetEndpoint: { allowedSchemas: [] },
};

const SEED: Record<string, Row[]> = {
  elements: [
    { id: 'mira', name: 'Mira', type: 'WORLDBUILDING', schemaId: 'character', order: 0, level: 0 },
    { id: 'tom', name: 'Tom', type: 'WORLDBUILDING', schemaId: 'character', order: 1, level: 0 },
  ],
  generators: [generator],
  timeSystems: [
    {
      id: 'reckoning',
      name: 'Imperial Reckoning',
      isBuiltIn: false,
      unitLabels: ['Age', 'Year'],
      subdivisions: [1000],
      format: 'Age {u0}, {u1}',
      parseSeparator: '/',
    },
  ],
  schemas: [character],
  customTags: [{ id: 'hero', name: 'Hero', icon: 'star', color: '#DC143C' }],
  customRelationshipTypes: [relationshipType],
  relationships: [
    {
      id: 'link',
      sourceElementId: 'mira',
      targetElementId: 'tom',
      relationshipTypeId: 'rival',
      createdAt: 'x',
      updatedAt: 'x',
    },
  ],
};

let server: Y.Doc;
let device: Y.Doc;
let documents: { mockRestore: () => void };

beforeEach(() => {
  server = new Y.Doc();
  for (const [name, rows] of Object.entries(SEED)) server.getArray(name).push(rows);
  device = new Y.Doc();
  Y.applyUpdate(device, Y.encodeStateAsUpdate(server));
  documents = spyOn(yjsService, 'getDocument').mockImplementation((async () => ({
    doc: server,
  })) as never);
});

afterEach(() => documents.mockRestore());

/** The app on `doc` changes a row as it does: the whole list, handed back. */
function change(doc: Y.Doc, list: string, id: string, edit: (row: Row) => Row): void {
  const array = doc.getArray<Row>(list);
  doc.transact(() =>
    writeRows(
      array,
      readRows(array).map((row) => (row.id === id ? edit(row) : row))
    )
  );
}

/** The device is back. */
function sync(): void {
  Y.applyUpdate(server, Y.encodeStateAsUpdate(device));
  Y.applyUpdate(device, Y.encodeStateAsUpdate(server));
}

/** The row on both sides, and how often it is stored. */
function row(list: string, id: string): Row & { copies: number } {
  const stored = server
    .getArray<Row>(list)
    .toArray()
    .filter((r) => r.id === id);
  const [joined] = joinRows(stored);
  expect(readRows(device.getArray<Row>(list)).find((r) => r.id === id)).toEqual(joined);
  return { ...joined, copies: stored.length };
}

const withFields = (...keys: string[]) => ({
  tabs: [{ key: 'basics', label: 'Basics', order: 0, fields: keys.map(field) }],
});

const fieldKeys = (schema: Row): string[] =>
  (schema.tabs as { fields: { key: string }[] }[])[0].fields.map((f) => f.key).toSorted();

describe('what an assistant changed while a device had no connection', () => {
  it('stays in a generator beside what was changed on the device', async () => {
    await call('update_generator', { generatorId: 'names', description: 'Of the hill clans' });
    change(device, 'generators', 'names', (r) => ({
      ...r,
      rules: [{ key: 'first', entries: [{ text: 'Brom' }, { text: 'Dagna' }, { text: 'Oin' }] }],
    }));
    sync();
    expect(row('generators', 'names')).toMatchObject({
      copies: 2,
      description: 'Of the hill clans',
      rules: [{ key: 'first', entries: [{ text: 'Brom' }, { text: 'Dagna' }, { text: 'Oin' }] }],
    });
  });

  it('stays in a calendar, a tag and a template', async () => {
    await call('update_time_system', { timeSystemId: 'reckoning', format: '{u1} in age {u0}' });
    await call('update_tag', { tagId: 'hero', color: '#228B22' });
    await call('update_schema', {
      schemaId: 'character',
      operations: [{ op: 'add_field', tabKey: 'basics', field: field('eyes') }],
    });
    change(device, 'timeSystems', 'reckoning', (r) => ({ ...r, name: 'Old Reckoning' }));
    change(device, 'customTags', 'hero', (r) => ({ ...r, name: 'Heroine' }));
    change(device, 'schemas', 'character', (r) => ({ ...r, ...withFields('age', 'hair') }));
    sync();
    expect(row('timeSystems', 'reckoning')).toMatchObject({
      name: 'Old Reckoning',
      format: '{u1} in age {u0}',
    });
    expect(row('customTags', 'hero')).toMatchObject({ name: 'Heroine', color: '#228B22' });
    expect(fieldKeys(row('schemas', 'character'))).toEqual(['age', 'eyes', 'hair']);
  });
});

describe('a row that was changed on two devices', () => {
  beforeEach(() => {
    change(server, 'generators', 'names', (r) => ({ ...r, description: 'Of the hill clans' }));
    change(device, 'generators', 'names', (r) => ({ ...r, icon: 'group' }));
    change(server, 'timeSystems', 'reckoning', (r) => ({ ...r, format: '{u1} in age {u0}' }));
    change(device, 'timeSystems', 'reckoning', (r) => ({ ...r, name: 'Old Reckoning' }));
    change(server, 'schemas', 'character', (r) => ({ ...r, ...withFields('age', 'eyes') }));
    change(device, 'schemas', 'character', (r) => ({ ...r, ...withFields('age', 'hair') }));
    change(server, 'customTags', 'hero', (r) => ({ ...r, color: '#228B22' }));
    change(device, 'customTags', 'hero', (r) => ({ ...r, name: 'Heroine' }));
    change(server, 'customRelationshipTypes', 'rival', (r) => ({ ...r, name: 'Enemy' }));
    change(device, 'customRelationshipTypes', 'rival', (r) => ({ ...r, inverseLabel: 'Hates' }));
    change(server, 'relationships', 'link', (r) => ({ ...r, note: 'Since the storm' }));
    change(device, 'relationships', 'link', (r) => ({ ...r, updatedAt: 'y' }));
    sync();
  });

  it.each([
    ['list_generators', {}, ['Of the hill clans', '"group"']],
    ['list_time_systems', {}, ['Old Reckoning', '{u1} in age {u0}']],
    ['get_project_schemas', {}, ['"eyes"', '"hair"']],
    ['list_tags', {}, ['Heroine', '#228B22']],
    ['search_relationships', { elementId: 'mira' }, ['Enemy', 'Since the storm']],
  ] as [string, Record<string, unknown>, string[]][])(
    'is read whole by %s',
    async (tool, args, expected) => {
      const text = await call(tool, args);
      for (const part of expected) expect(text).toContain(part);
    }
  );

  it('is one row after an assistant has changed it, with all changes', async () => {
    await call('update_generator', { generatorId: 'names', name: 'Names' });
    await call('update_time_system', { timeSystemId: 'reckoning', parseSeparator: '-' });
    await call('update_schema', { schemaId: 'character', name: 'Person' });
    await call('update_tag', { tagId: 'hero', icon: 'bolt' });
    Y.applyUpdate(device, Y.encodeStateAsUpdate(server));
    expect(row('generators', 'names')).toMatchObject({
      copies: 1,
      name: 'Names',
      description: 'Of the hill clans',
      icon: 'group',
    });
    expect(row('timeSystems', 'reckoning')).toMatchObject({
      copies: 1,
      name: 'Old Reckoning',
      format: '{u1} in age {u0}',
      parseSeparator: '-',
    });
    const schema = row('schemas', 'character');
    expect(schema).toMatchObject({ copies: 1, name: 'Person' });
    expect(fieldKeys(schema)).toEqual(['age', 'eyes', 'hair']);
    expect(row('customTags', 'hero')).toMatchObject({
      copies: 1,
      name: 'Heroine',
      color: '#228B22',
      icon: 'bolt',
    });
  });

  it('goes as a whole when an assistant deletes it', async () => {
    await call('delete_relationship', { relationshipId: 'link' });
    await call('delete_generator', { generatorId: 'names' });
    await call('delete_tag', { tagId: 'hero' });
    expect(server.getArray('relationships').toArray()).toEqual([]);
    expect(server.getArray('generators').toArray()).toEqual([]);
    expect(server.getArray('customTags').toArray()).toEqual([]);
  });
});
