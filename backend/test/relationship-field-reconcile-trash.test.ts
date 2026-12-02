import { describe, expect, it } from 'bun:test';
import { TRASH_MAP_KEY } from '@inkweld/project-library';
import * as Y from 'yjs';

import {
  reconcileRelationshipFieldsInDoc,
  type StoredRelationship,
} from '../src/utils/relationship-field-reconcile';

const TYPE_ID = 'fieldrel-ally';

function relationship(id: string, targetElementId: string): StoredRelationship {
  return {
    id,
    sourceElementId: 'hero',
    targetElementId,
    relationshipTypeId: TYPE_ID,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

/**
 * A relationship field can't show a link to an element in the Trash, so an
 * MCP write that sets the field must not treat that link as dangling: a
 * restore would otherwise come back without it.
 */
describe('reconcileRelationshipFieldsInDoc and the Trash', () => {
  it('keeps links to trashed elements and still removes dangling ones', () => {
    const doc = new Y.Doc();
    doc.getArray('elements').insert(0, [
      { id: 'hero', level: 0, parentId: null },
      { id: 'sidekick', level: 0, parentId: null },
    ]);
    doc.getMap(TRASH_MAP_KEY).set('mentor', {
      id: 'mentor',
      trashedAt: '2026-01-01T00:00:00.000Z',
      elements: [{ id: 'mentor', level: 0, parentId: null }],
      parentId: null,
      previousSiblingId: null,
      siblingIndex: 0,
    });
    doc
      .getArray<StoredRelationship>('relationships')
      .insert(0, [relationship('r1', 'mentor'), relationship('r2', 'gone')]);

    const [result] = reconcileRelationshipFieldsInDoc(
      doc,
      [{ sourceElementId: 'hero', relationshipTypeId: TYPE_ID, desiredIds: ['sidekick'] }],
      { newId: () => 'r3' }
    );

    expect(result.removed.map((r) => r.id)).toEqual(['r2']);
    expect(result.added.map((r) => r.targetElementId)).toEqual(['sidekick']);
    const remaining = doc.getArray<StoredRelationship>('relationships').toArray();
    expect(remaining.map((r) => r.id).sort()).toEqual(['r1', 'r3']);
  });
});
