/**
 * `update_worldbuilding` routes each field to the element's identity map or its
 * template (`worldbuilding`) map. A template may define a field keyed
 * `description`, which must stay writable even though `description` is also an
 * identity key.
 */
import { describe, it, expect, afterEach, spyOn } from 'bun:test';
import * as Y from 'yjs';
import '../src/mcp';
import { handleMcpRequest } from '../src/mcp/mcp.handler';
import { MCP_PROTOCOL_VERSION, META_KEYS } from '../src/mcp/mcp.types';
import { yjsService } from '../src/services/yjs.service';
import { activityService } from '../src/services/activity.service';
import { routeWorldbuildingFields, schemaFieldKeys } from '../src/mcp/tools/worldbuilding-fields';

const grants = [
  {
    projectId: 'id-novel',
    username: 'alice',
    slug: 'novel',
    role: 'editor',
    permissions: ['write:worldbuilding'],
  },
];

const spies: Array<{ mockRestore: () => void }> = [];

const ELEMENT_DOC = 'alice:novel:el-1/';
const PROJECT_DOC = 'alice:novel:elements/';

const schemaWithDescription = {
  id: 'custom-1',
  name: 'Faction',
  icon: 'groups',
  description: '',
  version: 1,
  tabs: [
    {
      key: 'general',
      label: 'General',
      fields: [
        { key: 'description', label: 'Description', type: 'textarea' },
        { key: 'motto', label: 'Motto', type: 'text' },
      ],
    },
  ],
};

const schemaWithoutDescription = {
  ...schemaWithDescription,
  id: 'custom-2',
  tabs: [{ key: 'general', label: 'General', fields: [{ key: 'motto', label: 'Motto' }] }],
};

async function updateWorldbuilding(fields: Record<string, unknown>) {
  const mcpContext = { type: 'oauth', userId: 'u', username: 'alice', grants };
  const body = {
    jsonrpc: '2.0',
    method: 'tools/call',
    id: 1,
    params: {
      name: 'update_worldbuilding',
      arguments: { project: 'alice/novel', elementId: 'el-1', fields },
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
  return (await res.json()) as {
    result?: {
      isError?: boolean;
      content?: { text: string }[];
      structuredContent?: { identityFields: string[]; worldbuildingFields: string[] };
    };
  };
}

/**
 * Serve an element doc (and the project doc holding the shared schemas) from
 * yjsService. `copy` is the element's own schema copy; `schemaId` points at a
 * shared schema when there is no copy.
 */
function seedDocs(options: {
  copy?: unknown;
  schemaId?: string;
  shared?: unknown[];
  type?: string;
  stored?: Record<string, unknown>;
}) {
  const elementDoc = new Y.Doc();
  for (const [key, value] of Object.entries(options.stored ?? {})) {
    elementDoc.getMap('worldbuilding').set(key, value);
  }
  if (options.copy) elementDoc.getMap('schema').set('snapshot', options.copy);
  if (options.schemaId) elementDoc.getMap('worldbuilding').set('schemaId', options.schemaId);
  const projectDoc = new Y.Doc();
  projectDoc.getArray('schemas').push(options.shared ?? []);
  projectDoc.getArray('elements').push([
    {
      id: 'el-1',
      name: 'The Lantern Guild',
      type: options.type ?? 'WORLDBUILDING',
      parentId: null,
      level: 0,
      order: 0,
      version: 0,
      metadata: {},
    },
  ]);
  spies.push(
    spyOn(yjsService, 'getDocument').mockImplementation(((docId: string) => {
      if (docId === ELEMENT_DOC) return Promise.resolve({ doc: elementDoc });
      if (docId === PROJECT_DOC) return Promise.resolve({ doc: projectDoc });
      return Promise.reject(new Error(`unexpected doc ${docId}`));
    }) as never),
    spyOn(activityService, 'record').mockResolvedValue(undefined as never)
  );
  return {
    identity: () => elementDoc.getMap('identity').toJSON(),
    // lastModified is stamped on every write; covered in mcp-worldbuilding-nested.test.ts
    worldbuilding: () => {
      const { lastModified: _lastModified, ...data } = elementDoc.getMap('worldbuilding').toJSON();
      return data;
    },
  };
}

describe('update_worldbuilding field routing', () => {
  afterEach(() => {
    spies.splice(0).forEach((s) => s.mockRestore());
  });

  it("writes a bare description to the template field when the element's schema defines one", async () => {
    const doc = seedDocs({ copy: schemaWithDescription });

    const json = await updateWorldbuilding({ description: 'Template text', motto: 'Onward' });

    expect(json.result?.isError).toBeUndefined();
    expect(doc.worldbuilding()).toEqual({ description: 'Template text', motto: 'Onward' });
    expect(doc.identity()).toEqual({});
    expect(json.result?.structuredContent?.worldbuildingFields).toEqual(['description', 'motto']);
  });

  it('writes identity.description to the identity field even when the schema defines description', async () => {
    const doc = seedDocs({ copy: schemaWithDescription });

    await updateWorldbuilding({ 'identity.description': 'Panel text', description: 'Field text' });

    expect(doc.identity()).toEqual({ description: 'Panel text' });
    expect(doc.worldbuilding()).toEqual({ description: 'Field text' });
  });

  it('falls back to the shared schema when the element has no schema copy', async () => {
    const doc = seedDocs({ schemaId: 'custom-1', shared: [schemaWithDescription] });

    await updateWorldbuilding({ description: 'Template text' });

    expect(doc.worldbuilding()).toMatchObject({ description: 'Template text' });
    expect(doc.identity()).toEqual({});
  });

  it('keeps a bare description and image on the identity map when the schema does not define them', async () => {
    const doc = seedDocs({ copy: schemaWithoutDescription });

    const json = await updateWorldbuilding({
      description: 'Panel text',
      image: 'media://a.png',
      motto: 'Onward',
    });

    expect(doc.identity()).toEqual({ description: 'Panel text', image: 'media://a.png' });
    expect(doc.worldbuilding()).toEqual({ motto: 'Onward' });
    expect(json.result?.structuredContent?.identityFields).toEqual(['description', 'image']);
  });
});

describe('update_worldbuilding and the template of the entry', () => {
  const hero = {
    id: 'hero',
    name: 'Hero',
    tabs: [
      {
        key: 'basic',
        label: 'Basic',
        fields: [
          { key: 'age', label: 'Age', type: 'text' },
          { key: 'level', label: 'Level', type: 'number' },
          { key: 'alive', label: 'Alive', type: 'checkbox' },
          { key: 'mood', label: 'Mood', type: 'select', options: ['Calm', 'Angry'] },
          { key: 'rank', label: 'Rank', type: 'select' },
          { key: 'country', label: 'Country', type: 'select', options: ['US', 'us', 'UK'] },
          {
            key: 'grade',
            label: 'Grade',
            type: 'select',
            options: [
              { value: 'a', label: 'b' },
              { value: 'b', label: 'c' },
            ],
          },
          {
            key: 'speaks',
            label: 'Speaks',
            type: 'multiselect',
            options: [
              { value: 'elv', label: 'Elvish' },
              { value: 'dwa', label: 'Dwarvish' },
            ],
          },
        ],
      },
      {
        key: 'more',
        label: 'More',
        fields: [
          { key: 'personality.traits', label: 'Traits', type: 'array' },
          { key: 'appearance.eyeColor', label: 'Eyes', type: 'text' },
          { key: 'lair', label: 'Lair', type: 'map' },
        ],
      },
    ],
  };

  afterEach(() => {
    spies.splice(0).forEach((s) => s.mockRestore());
  });

  it.each([
    [{ age: 34 }, { age: '34' }],
    [{ level: '7' }, { level: 7 }],
    [{ level: '' }, { level: '' }],
    [{ alive: 'false' }, { alive: false }],
    [{ mood: 'angry' }, { mood: 'Angry' }],
    [{ mood: null }, { mood: null }],
    [{ mood: '' }, { mood: '' }],
    [{ rank: 'Captain' }, { rank: 'Captain' }],
    [{ speaks: ['Elvish', 'DWA'] }, { speaks: ['elv', 'dwa'] }],
    [{ speaks: '["Elvish"]' }, { speaks: ['elv'] }],
    [{ country: 'us' }, { country: 'us' }],
    [{ country: 'uk' }, { country: 'UK' }],
    [{ grade: 'b' }, { grade: 'b' }],
    [{ grade: 'C' }, { grade: 'b' }],
    [{ personality: {}, age: '34' }, { age: '34' }],
    [{ 'personality.traits': '["brave", 7]' }, { personality: { traits: ['brave', '7'] } }],
    [{ personality: { traits: [] } }, { personality: { traits: [] } }],
    [{ lair: { x: 3 }, age: '34' }, null],
    [{ lair: 12 }, { lair: 12 }],
  ])('writes %p as the form keeps it', async (fields, stored) => {
    const doc = seedDocs({ copy: hero });

    const { result } = await updateWorldbuilding(fields);

    expect(result?.isError ?? false).toBe(stored === null);
    expect(doc.worldbuilding()).toEqual(stored ?? {});
  });

  it.each([
    [{ level: 'seven' }, '"level" must be a number.'],
    [{ alive: 'yes' }, '"alive" must be true or false.'],
    [{ mood: 'sad' }, '"mood" must be one of "Calm", "Angry" (got "sad").'],
    [{ speaks: ['Elvish', 'Orcish'] }, '"speaks"[1] must be one of "elv", "dwa" (got "Orcish").'],
    [
      { 'personality.traits': 'Brave but stubborn' },
      '"personality.traits" is a list: send all of its entries, in an array.',
    ],
    [{ 'personality.traits': [{ name: 'brave' }] }, '"personality.traits"[0] must be a string.'],
    [
      { eyeColour: 'green', 'worldbuilding.name': 'Mara' },
      'The template has no field "eyeColour", "name". Its fields: age, level, alive, mood, rank, ' +
        'country, grade, speaks, personality.traits, appearance.eyeColor, lair.',
    ],
    [
      { 'identity.eyes': 'green' },
      'There is no identity field "eyes", only description and image.',
    ],
    [{ country: 'Us' }, '"country" must be one of "US", "us", "UK" (got "Us").'],
    [{ level: {} }, '"level" must be a number.'],
    [
      { typo: {} },
      'The template has no field "typo". Its fields: age, level, alive, mood, rank, country, ' +
        'grade, speaks, personality.traits, appearance.eyeColor, lair.',
    ],
    [{ image: ['a.png'] }, '"image" must be a string.'],
    [
      // What get_element_full shows in place of a picture that is stored inside the entry
      { image: '[picture stored inside the entry, image/png, 204 KB]' },
      '"image" must be the address of a picture: a media:// URL from list_project_media, or an https:// one.',
    ],
  ])('refuses %p, which the app would not show', async (fields, reason) => {
    const doc = seedDocs({ copy: hero });

    const { result } = await updateWorldbuilding({ age: '34', description: 'New', ...fields });

    expect(result?.isError).toBe(true);
    expect(result?.content?.[0].text).toBe(`Error: nothing was changed. ${reason}`);
    expect(doc.worldbuilding()).toEqual({});
    expect(doc.identity()).toEqual({});
  });

  it.each(['https://pictures.example/mara.png', 'data:image/png;base64,AAAA', ''])(
    'takes "%s" for the picture',
    async (image) => {
      const doc = seedDocs({ copy: hero });

      const { result } = await updateWorldbuilding({ image });

      expect(result?.isError).toBeUndefined();
      expect(doc.identity()).toEqual({ image });
    }
  );

  it('takes any key for an entry without a template', async () => {
    const doc = seedDocs({});

    const { result } = await updateWorldbuilding({ eyeColour: 'green', goals: 'Find the tide.' });

    expect(result?.isError).toBeUndefined();
    expect(doc.worldbuilding()).toEqual({ eyeColour: 'green', goals: 'Find the tide.' });
  });

  it.each([
    [{ summary: 'New', 'group.child': 'one', group: 'text' }, 'group.child'],
    [{ 'identity.description': 'New', kept: 'text' }, 'nested values that would be lost (child)'],
  ])('writes all of %p or nothing', async (fields, reason) => {
    const doc = seedDocs({ stored: { kept: { child: 'old' } } });

    const { result } = await updateWorldbuilding(fields);

    expect(result?.isError).toBe(true);
    expect(result?.content?.[0].text).toContain(reason);
    expect(doc.worldbuilding()).toEqual({ kept: { child: 'old' } });
    expect(doc.identity()).toEqual({});
  });

  it('refuses a chapter, which shows no fields', async () => {
    const doc = seedDocs({ type: 'ITEM' });

    const { result } = await updateWorldbuilding({ age: '34' });

    expect(result?.isError).toBe(true);
    expect(result?.content?.[0].text).toBe(
      'Error: nothing was changed. Element "el-1" is type "ITEM", and only WORLDBUILDING ' +
        'elements have fields.'
    );
    expect(doc.worldbuilding()).toEqual({});
  });
});

describe('routeWorldbuildingFields', () => {
  it('honours explicit prefixes regardless of the schema', () => {
    expect(
      routeWorldbuildingFields(
        { 'identity.description': 'a', 'worldbuilding.image': 'b' },
        new Set(['description'])
      )
    ).toEqual({ identity: { description: 'a' }, worldbuilding: { image: 'b' } });
  });

  it('only strips the leading prefix', () => {
    expect(routeWorldbuildingFields({ 'identity.identity.x': 1 }, new Set())).toEqual({
      identity: { 'identity.x': 1 },
      worldbuilding: {},
    });
  });
});

describe('schemaFieldKeys', () => {
  it('collects field keys across tabs and tolerates malformed schemas', () => {
    expect(schemaFieldKeys(schemaWithDescription)).toEqual(new Set(['description', 'motto']));
    expect(schemaFieldKeys({ tabs: [{}, { fields: [{}, { key: 'x' }] }] })).toEqual(new Set(['x']));
    expect(schemaFieldKeys(null)).toEqual(new Set());
  });
});
