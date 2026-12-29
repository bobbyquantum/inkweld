/** The whole-tree input of `replace_all_elements`, checked and joined with what is stored. */
import { describe, expect, it } from 'bun:test';
import {
  type ElementInput,
  elementInputError,
  elementsFromInput,
} from '../src/mcp/tools/tree-helpers';
import type { Element } from '../src/schemas/element.schemas';

const row = (id: string, level: number, extra: object = {}): ElementInput => ({
  id,
  name: `Name of ${id}`,
  type: 'FOLDER',
  level,
  ...extra,
});

const stored: Element = {
  id: 'scene',
  name: 'Scene',
  type: 'ITEM',
  parentId: 'old-folder',
  level: 1,
  order: 7,
  expandable: false,
  version: 3,
  schemaId: 'conversation',
  metadata: { synopsis: 'They meet', status: 'draft' },
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('elementInputError', () => {
  it('takes a tree of any depth, and none', () => {
    expect(elementInputError([])).toBeNull();
    expect(
      elementInputError([row('a', 0), row('b', 1), row('c', 2), row('d', 1), row('e', 0)])
    ).toBeNull();
  });

  it.each([
    [[row('a', 1)], 'level can be 0 to 0'],
    [[row('a', 0), row('b', 1), row('c', 3)], 'level can be 0 to 2'],
    [[row('a', 0), row('b', -1)], '"Name of b" is at level -1'],
    [[row('a', 0), row('b', 0.5)], '"Name of b" is at level 0.5'],
    [[row('a', 0), row('b', 0, { level: undefined })], '"Name of b" is at level undefined'],
    [[row('a', 0), row('a', 0)], 'The id "a" is there twice'],
    [[row('a', 0), row('b', 0, { type: 'CHAPTER' })], 'invalid type "CHAPTER"'],
    [[row('a', 0), row('', 0)], 'Element 1 needs an id and a name'],
    [[row('a', 0), row('b', 0, { name: undefined })], 'Element 1 needs an id and a name'],
    [[row('a', 0), null], 'Element 1 needs an id and a name'],
  ])('names what is wrong with list %#', (input, message) => {
    expect(elementInputError(input)).toContain(message);
  });
});

describe('elementsFromInput', () => {
  it('puts a new name, type and place on a stored element, and keeps the rest', () => {
    const [folder, scene] = elementsFromInput(
      [row('folder', 0), { id: 'scene', name: 'The meeting', type: 'ITEM', level: 1 }],
      [stored]
    );
    expect(folder).toEqual({
      id: 'folder',
      name: 'Name of folder',
      type: 'FOLDER',
      level: 0,
      order: 0,
      parentId: null,
      expandable: true,
      version: 0,
      metadata: {},
    });
    expect(scene).toEqual({ ...stored, name: 'The meeting', order: 1, parentId: 'folder' });
  });

  it('takes nothing but the known properties from the input', () => {
    const input = { ...row('scene', 0), type: 'ITEM', metadata: {}, schemaId: 'other', order: 40 };
    const [scene] = elementsFromInput([input as ElementInput], [stored]);
    expect(scene).toMatchObject({
      metadata: stored.metadata,
      schemaId: 'conversation',
      order: 0,
      expandable: false,
    });
  });
});
