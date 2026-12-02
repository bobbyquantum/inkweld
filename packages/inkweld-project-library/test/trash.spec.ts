import { describe, expect, it } from 'vitest';

import { isTrashEntryRecord, type TrashEntryRecord, trashedElementIds } from '../src/trash';

const entry = (id: string, childIds: string[] = []): TrashEntryRecord => ({
  id,
  trashedAt: '2026-01-01T00:00:00.000Z',
  elements: [
    { id, level: 0, parentId: null },
    ...childIds.map(childId => ({ id: childId, level: 1, parentId: id })),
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

    it.each([
      ['null', null],
      ['a string', 'a'],
      ['no id', { ...entry('a'), id: 1 }],
      ['no timestamp', { ...entry('a'), trashedAt: undefined }],
      ['no elements', { ...entry('a'), elements: [] }],
      ['an element without id', { ...entry('a'), elements: [{ id: 'a' }, null] }],
      ['a root that is not first', { ...entry('a'), id: 'b' }],
    ])('rejects %s', (_label, value) => {
      expect(isTrashEntryRecord(value)).toBe(false);
    });
  });

  describe('trashedElementIds', () => {
    it('collects the roots and descendants of valid entries', () => {
      expect([...trashedElementIds([entry('a', ['b', 'c']), entry('d'), { junk: true }])]).toEqual([
        'a',
        'b',
        'c',
        'd',
      ]);
    });
  });
});
