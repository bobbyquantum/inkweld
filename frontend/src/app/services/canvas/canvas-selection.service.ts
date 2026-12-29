import { inject, Injectable } from '@angular/core';
import { CanvasService } from '@services/canvas/canvas.service';
import { CanvasRendererService } from '@services/canvas/canvas-renderer.service';
import Konva from 'konva';

import { rectsIntersect } from '../../pages/project/tabs/canvas/canvas-utils';
import { isChangeable } from './canvas-handles';

/**
 * Callbacks the selection service uses to notify the host component about
 * selection state changes.
 */
export interface SelectionCallbacks {
  /** Called when a single Konva node has been selected (e.g. via rect-select of one). */
  onSingleSelected: (objectId: string) => void;
  /** Called when a rectangle picked up more than one object. */
  onMultiSelected: (objectIds: string[]) => void;
  /** Called when nothing is selected any more. */
  onCleared: () => void;
}

/**
 * Component-scoped service that manages selection state on the Konva stage:
 * picking nodes by id, by rectangle, by pointer hit-test, and clearing
 * selection. Also handles deletion of the currently selected object,
 * including cleaning up pin relationships.
 */
@Injectable()
export class CanvasSelectionService {
  private readonly renderer = inject(CanvasRendererService);
  private readonly canvasService = inject(CanvasService);

  /** Give the object the handles that suit it. */
  selectNode(node: Konva.Node): void {
    // Background images can be picked in the objects sidebar, but must never
    // grow transform handles — they are moved by detaching them first.
    const isBackground = node.getAttr('inkBackground') === true;
    this.renderer.attachHandles(isBackground ? [] : [node]);
  }

  /**
   * Give several objects handles together. Objects without a node yet are
   * skipped, so a pasted group is picked up once it has rendered.
   */
  selectNodes(objectIds: readonly string[]): void {
    this.renderer.attachHandles(
      objectIds.flatMap(id => {
        const node = this.renderer.konvaNodes.get(id);
        return node ? [node] : [];
      })
    );
  }

  /**
   * Select all Konva nodes whose bounding box intersects the given rect.
   * What is locked or on a hidden layer can't be edited, so it is left out.
   * Notifies callbacks about none, one or several so the host can keep its
   * selection signals in sync.
   */
  selectNodesInRect(
    rect: { x: number; y: number; width: number; height: number },
    callbacks: SelectionCallbacks
  ): void {
    this.selectWhere(
      (node, kLayer) =>
        rectsIntersect(rect, node.getClientRect({ relativeTo: kLayer })),
      callbacks
    );
  }

  /** Select everything that a rectangle around the whole canvas would. */
  selectAll(callbacks: SelectionCallbacks): void {
    this.selectWhere(() => true, callbacks);
  }

  private selectWhere(
    matches: (node: Konva.Node, kLayer: Konva.Layer) => boolean,
    callbacks: SelectionCallbacks
  ): void {
    const searchLayers: Konva.Layer[] = [...this.renderer.konvaLayers.values()];
    // Pins live on the annotations overlay but can be selected with the rest.
    if (this.renderer.annotationsLayer) {
      searchLayers.push(this.renderer.annotationsLayer);
    }
    const selected = searchLayers.flatMap(kLayer =>
      kLayer
        .getChildren()
        .filter(
          (child: Konva.Node) =>
            isChangeable(child) && child.visible() && matches(child, kLayer)
        )
    );
    this.renderer.attachHandles(selected);

    const ids = selected.map(node => node.id()).filter(Boolean);
    if (ids.length === 0) callbacks.onCleared();
    else if (ids.length === 1) callbacks.onSingleSelected(ids[0]);
    else callbacks.onMultiSelected(ids);
  }

  /**
   * Hit-test the current pointer position. If a known object lies under it,
   * invoke the callback with its id.
   */
  selectObjectAtPointer(callbacks: { onSelect: (id: string) => void }): void {
    const stage = this.renderer.stage;
    if (!stage) return;

    const pos = stage.getPointerPosition();
    if (!pos) return;

    const shape = stage.getIntersection(pos);
    if (!shape) return;

    const target = this.getTopLayerNode(shape);
    const objId = target.id();
    if (objId && this.renderer.konvaNodes.has(objId)) {
      callbacks.onSelect(objId);
    }
  }

  /** Take the handles away. */
  clearSelection(): void {
    this.renderer.attachHandles([]);
  }

  /**
   * Remove the object with the given id. Relationship cleanup for linked
   * objects happens inside CanvasService.removeObjects.
   */
  deleteObject(objectId: string): void {
    this.canvasService.removeObject(objectId);
  }

  /**
   * The given objects that are neither locked nor on a locked or hidden layer.
   * Pins belong to no layer.
   */
  editableIds(objectIds: readonly string[]): string[] {
    const config = this.canvasService.activeConfig();
    const closed = new Set(
      config?.layers.filter(l => l.locked || !l.visible).map(l => l.id)
    );
    const kept = new Set(
      config?.objects
        .filter(o => o.locked || (o.type !== 'pin' && closed.has(o.layerId)))
        .map(o => o.id)
    );
    return objectIds.filter(id => !kept.has(id));
  }

  /** Remove several objects as one undo step. */
  deleteObjects(objectIds: string[]): void {
    this.canvasService.removeObjects(objectIds);
  }

  /** Walk up the parent chain until the immediate child of the layer. */
  private getTopLayerNode(shape: Konva.Node): Konva.Node {
    let target: Konva.Node = shape;
    while (target.parent && !(target.parent instanceof Konva.Layer)) {
      target = target.parent;
    }
    return target;
  }
}
