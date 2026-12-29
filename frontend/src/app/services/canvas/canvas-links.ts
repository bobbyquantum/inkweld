import { type CanvasObject, isLinkableObject } from '@models/canvas.model';
import type { ElementRelationship } from '@models/element-ref.model';
import type { RelationshipService } from '@services/relationship/relationship.service';

/**
 * Keeps the relationships behind the links of a canvas in step with it.
 *
 * A linked pin or region has a relationship, by which its element lists the
 * canvas. When the object goes, or its link does, so does the relationship. It
 * comes back as it was when undo or redo brings the link back.
 */
export class CanvasLinks {
  /** What went along with its object, by id. */
  private readonly removed = new Map<string, ElementRelationship>();

  /** @param relationships asked for only when a link comes or goes. */
  constructor(private readonly relationships: () => RelationshipService) {}

  /** The objects of the canvas are about to change. */
  follow(
    before: readonly CanvasObject[],
    after: readonly CanvasObject[]
  ): void {
    if (before === after) return;
    const had = relationshipIds(before);
    const has = relationshipIds(after);
    this.remove([...had].filter(id => !has.has(id)));
    this.restore([...has].filter(id => !had.has(id)));
  }

  /** Nothing that went can come back any more. */
  forget(): void {
    this.removed.clear();
  }

  private remove(ids: readonly string[]): void {
    if (ids.length === 0) return;
    const doomed = new Set(ids);
    for (const relationship of this.relationships().getAllRelationships()) {
      if (doomed.has(relationship.id)) {
        this.removed.set(relationship.id, relationship);
      }
    }
    // One write for all: each rewrites the list that the project shares.
    this.relationships().removeRelationships(ids);
  }

  private restore(ids: readonly string[]): void {
    const back = ids.flatMap(id => this.removed.get(id) ?? []);
    if (back.length === 0) return;
    for (const { id } of back) this.removed.delete(id);
    this.relationships().restoreRelationships(back);
  }
}

function relationshipIds(objects: readonly CanvasObject[]): Set<string> {
  return new Set(
    objects.flatMap(obj =>
      isLinkableObject(obj) && obj.relationshipId ? [obj.relationshipId] : []
    )
  );
}
