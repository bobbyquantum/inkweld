import { describe, expect, it } from 'bun:test';
import * as Y from 'yjs';

import { listProjectDocuments } from '../src/utils/project-documents';

/** An elements document with these rows, and these subtrees in its Trash. */
function elementsDoc(
  rows: unknown[],
  trashed: Array<{ id: string; elements: Array<Record<string, unknown>> }> = []
): Y.Doc {
  const doc = new Y.Doc();
  doc.getArray('elements').push(rows);
  for (const { id, elements } of trashed) {
    doc.getMap('trash').set(id, {
      id,
      trashedAt: '2026-12-01T00:00:00.000Z',
      parentId: null,
      previousSiblingId: null,
      siblingIndex: 0,
      elements: elements.map((element) => ({ level: 0, parentId: null, ...element })),
    });
  }
  return doc;
}

describe('listProjectDocuments', () => {
  it('names the tree, the chapters and the entries, but nothing that lives in the tree', () => {
    const doc = elementsDoc([
      { id: 'folder', type: 'FOLDER' },
      { id: 'chapter', type: 'ITEM' },
      { id: 'hero', type: 'WORLDBUILDING' },
      { id: 'map', type: 'CANVAS' },
    ]);

    expect(listProjectDocuments('alice:novel', doc)).toEqual([
      'alice:novel:elements',
      'alice:novel:chapter',
      'alice:novel:hero',
    ]);
  });

  it('names what is in the Trash, which can be restored', () => {
    const doc = elementsDoc(
      [{ id: 'chapter', type: 'ITEM' }],
      [
        {
          id: 'part',
          elements: [
            { id: 'part', type: 'FOLDER' },
            { id: 'cut', type: 'ITEM' },
            { id: 'villain', type: 'WORLDBUILDING' },
          ],
        },
      ]
    );

    expect(listProjectDocuments('alice:novel', doc)).toEqual([
      'alice:novel:elements',
      'alice:novel:chapter',
      'alice:novel:cut',
      'alice:novel:villain',
    ]);
  });

  it('names an element once that is stored twice, and passes over rows without an id', () => {
    const doc = elementsDoc(
      [{ id: 'chapter', type: 'ITEM' }, { id: 'chapter', type: 'ITEM' }, { type: 'ITEM' }, null],
      [{ id: 'chapter', elements: [{ id: 'chapter', type: 'ITEM' }] }]
    );

    expect(listProjectDocuments('alice:novel', doc)).toEqual([
      'alice:novel:elements',
      'alice:novel:chapter',
    ]);
  });
});
