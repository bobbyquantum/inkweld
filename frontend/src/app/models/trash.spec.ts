import { type Element, ElementType } from '@inkweld/index';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import {
  applyTrashChange,
  elementsIncludingTrash,
  readTrashEntries,
  TRASH_MAP_KEY,
  type TrashEntry,
} from './trash';

function entry(id: string, trashedAt: string): TrashEntry {
  const element: Element = {
    id,
    name: id,
    type: ElementType.Item,
    parentId: null,
    level: 0,
    order: 0,
    expandable: false,
    version: 0,
    metadata: {},
  };
  return {
    id,
    trashedAt,
    elements: [element],
    parentId: null,
    previousSiblingId: null,
    siblingIndex: 0,
  };
}

const older = entry('older', '2026-01-01T00:00:00.000Z');
const newer = entry('newer', '2026-02-01T00:00:00.000Z');

describe('trash model', () => {
  it('reads valid entries, newest first, and skips anything else', () => {
    expect(readTrashEntries([older, { id: 'junk' }, newer, null])).toEqual([
      newer,
      older,
    ]);
  });

  it('applies removals and additions', () => {
    const replaced = { ...older, trashedBy: 'ann' };
    expect(
      applyTrashChange([older, newer], { remove: ['newer'], put: [replaced] })
    ).toEqual([replaced]);
    expect(applyTrashChange([older], { put: [newer] })).toEqual([newer, older]);
  });

  it('lists the elements of a document, those in the Trash included', () => {
    const doc = new Y.Doc();
    doc.getArray('elements').insert(0, newer.elements);
    doc.getMap(TRASH_MAP_KEY).set(older.id, older);

    expect(elementsIncludingTrash(doc).map(e => e.id)).toEqual([
      'newer',
      'older',
    ]);
  });

  it('lists an element once, or once per type when its copies disagree', () => {
    const [live] = newer.elements;
    const doc = new Y.Doc();
    doc.getArray('elements').insert(0, [live]);
    doc.getMap(TRASH_MAP_KEY).set(newer.id, {
      ...newer,
      elements: [live, { ...live, type: ElementType.Worldbuilding }],
    });

    expect(elementsIncludingTrash(doc).map(e => e.type)).toEqual([
      ElementType.Item,
      ElementType.Worldbuilding,
    ]);
  });
});
