import { inject, Injectable, signal } from '@angular/core';
import { type CanvasObject, isLinkableObject } from '@models/canvas.model';
import { CanvasService } from '@services/canvas/canvas.service';
import { RelationshipService } from '@services/relationship/relationship.service';
import { nanoid } from 'nanoid';

import { createLinkRelationship } from '../../pages/project/tabs/canvas/canvas-pin-helpers';

const PASTE_OFFSET = 20;
const DUPLICATE_OFFSET = 20;

/**
 * Owns clipboard state (the copied objects and whether the last op was a cut)
 * and the copy/cut/paste/duplicate operations on canvas objects.
 *
 * The host component still owns the selection signals and decides where to
 * paste; this service is purely the data plane.
 */
@Injectable()
export class CanvasClipboardService {
  private readonly canvasService = inject(CanvasService);
  private readonly relationshipService = inject(RelationshipService);

  /** The most recently copied/cut objects, or null if the clipboard is empty. */
  readonly clipboard = signal<readonly CanvasObject[] | null>(null);

  /** Whether {@link clipboard} originated from a cut (consumed on first paste). */
  private cut = false;

  /** Copy objects onto the clipboard. No-op when none of them exist. */
  copy(objectIds: readonly string[]): void {
    const objects = this.findObjects(objectIds);
    if (objects.length === 0) return;
    this.clipboard.set(objects.map(obj => this.stripRelationshipId(obj)));
    this.cut = false;
  }

  /**
   * Cut objects: place them on the clipboard and remove them from the canvas
   * (which also cleans up any backing relationships). Returns whether the
   * caller should clear its selection (true when the cut succeeded).
   */
  cutObjects(objectIds: readonly string[]): boolean {
    const objects = this.findObjects(objectIds);
    if (objects.length === 0) return false;

    this.clipboard.set(objects.map(obj => this.stripRelationshipId(obj)));
    this.cut = true;
    this.canvasService.removeObjects(objects.map(obj => obj.id));
    return true;
  }

  /**
   * Paste from the clipboard at `position`, attaching to `layerId`. Several
   * objects keep their arrangement, with the group's top-left corner at the
   * position. Returns the ids of the newly created objects.
   */
  paste(
    layerId: string,
    position: { x: number; y: number },
    elementId: string
  ): string[] {
    const sources = this.clipboard();
    if (!sources?.length) return [];

    const left = Math.min(...sources.map(obj => obj.x));
    const top = Math.min(...sources.map(obj => obj.y));
    const ids = this.addCopies(sources, elementId, obj => ({
      layerId,
      x: position.x + (obj.x - left) + PASTE_OFFSET,
      y: position.y + (obj.y - top) + PASTE_OFFSET,
    }));

    if (this.cut) {
      this.clipboard.set(null);
      this.cut = false;
    }

    return ids;
  }

  /** Duplicate objects with a small offset. Returns the new ids. */
  duplicate(objectIds: readonly string[], elementId: string): string[] {
    const objects = this.findObjects(objectIds);
    if (objects.length === 0) return [];
    return this.addCopies(objects, elementId, obj => ({
      x: obj.x + DUPLICATE_OFFSET,
      y: obj.y + DUPLICATE_OFFSET,
    }));
  }

  /** Add copies of `sources` in one edit, so that one undo removes them all. */
  private addCopies(
    sources: readonly CanvasObject[],
    elementId: string,
    place: (
      obj: CanvasObject
    ) => Partial<Pick<CanvasObject, 'layerId' | 'x' | 'y'>>
  ): string[] {
    const copies = sources.map(obj => {
      const copy: CanvasObject = {
        ...this.stripRelationshipId(obj),
        id: nanoid(),
        ...place(obj),
      };
      this.relinkCopy(copy, elementId);
      return copy;
    });
    this.canvasService.addObjects(copies);
    return copies.map(copy => copy.id);
  }

  /** Give a copied linked object its own backing relationship. */
  private relinkCopy(obj: CanvasObject, elementId: string): void {
    if (!isLinkableObject(obj) || !obj.linkedElementId) return;
    obj.relationshipId = createLinkRelationship(
      this.relationshipService,
      elementId,
      obj.linkedElementId,
      obj.type === 'pin' ? 'pin' : 'area'
    );
  }

  /** The objects with these ids, in stacking order. */
  private findObjects(objectIds: readonly string[]): CanvasObject[] {
    const wanted = new Set(objectIds);
    return (
      this.canvasService
        .activeConfig()
        ?.objects.filter(o => wanted.has(o.id)) ?? []
    );
  }

  private stripRelationshipId(obj: CanvasObject): CanvasObject {
    return isLinkableObject(obj)
      ? { ...obj, relationshipId: undefined }
      : { ...obj };
  }
}
