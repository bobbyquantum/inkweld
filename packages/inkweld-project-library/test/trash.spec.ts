import { describe, expect, it } from 'vitest';

import {
  isTrashEntryRecord,
  type TrashEntryRecord,
  trashedElementIds,
  trashedElements,
} from '../src/trash';

const entry = (id: string, childIds: string[] = []): TrashEntryRecord => ({
  id,
  trashedAt: '2026-01-01T00:00:00.000Z',
  elements: [
    { id, level: 0, parentId: null },
    ...childIds.map((childId) => ({ id: childId, level: 1, parentId: id })),
  ],
  parentId: null,
  previousSiblingId: null,
  siblingIndex: 0,
});

describe('trash', () => {
  describe('isTrashEntryRecord', () => {
    it('accepts an entry whose first element is its root', () => {
      expect(isTrashEntryRecord(entry('a', ['b']))).toBe(true);
    });

    it('accepts an entry with placement under a parent and extra element fields', () => {
      expect(
        isTrashEntryRecord({
          ...entry('a'),
          trashedBy: 'ann',
          parentId: 'p',
          previousSiblingId: 's',
          siblingIndex: 2,
          elements: [{ id: 'a', level: 3, parentId: 'p', name: 'A', order: 9 }],
        }),
      ).toBe(true);
    });

    it.each([
      ['null', null],
      ['a string', 'a'],
      ['no id', { ...entry('a'), id: 1 }],
      ['no timestamp', { ...entry('a'), trashedAt: undefined }],
      ['no elements', { ...entry('a'), elements: [] }],
      [
        'an element without id',
        { ...entry('a'), elements: [{ id: 'a' }, null] },
      ],
      [
        'an element with only an id',
        { ...entry('a'), elements: [{ id: 'a' }] },
      ],
      [
        'a fractional level',
        { ...entry('a'), elements: [{ id: 'a', level: 0.5, parentId: null }] },
      ],
      [
        'a negative level',
        { ...entry('a'), elements: [{ id: 'a', level: -1, parentId: null }] },
      ],
      [
        'a NaN level',
        {
          ...entry('a'),
          elements: [{ id: 'a', level: Number.NaN, parentId: null }],
        },
      ],
      [
        'an element parent that is not an id',
        { ...entry('a'), elements: [{ id: 'a', level: 0, parentId: 3 }] },
      ],
      ['no parent', { ...entry('a'), parentId: undefined }],
      [
        'a previous sibling that is not an id',
        { ...entry('a'), previousSiblingId: 7 },
      ],
      ['no sibling index', { ...entry('a'), siblingIndex: undefined }],
      ['a negative sibling index', { ...entry('a'), siblingIndex: -1 }],
      ['an infinite sibling index', { ...entry('a'), siblingIndex: Infinity }],
      ['a root that is not first', { ...entry('a'), id: 'b' }],
    ])('rejects %s', (_label, value) => {
      expect(isTrashEntryRecord(value)).toBe(false);
    });
  });

  describe('trashedElements', () => {
    it('gives every element of the valid entries by its id, as it was', () => {
      const folder = { id: 'a', level: 0, parentId: null, name: 'Cast' };
      const elara = { id: 'b', level: 1, parentId: 'a', name: 'Elara' };

      const found = trashedElements([
        { ...entry('a'), elements: [folder, elara] },
        { ...entry('c'), siblingIndex: -1 },
      ]);

      expect([...found]).toEqual([
        ['a', folder],
        ['b', elara],
      ]);
    });
  });

  describe('trashedElementIds', () => {
    it('collects the roots and descendants of valid entries', () => {
      expect([
        ...trashedElementIds([
          entry('a', ['b', 'c']),
          entry('d'),
          { junk: true },
          { id: 'x' },
        ]),
      ]).toEqual(['a', 'b', 'c', 'd']);
    });
  });
});
