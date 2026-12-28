import { inject, Injectable } from '@angular/core';
import { CanvasService } from '@services/canvas/canvas.service';
import { CanvasRendererService } from '@services/canvas/canvas-renderer.service';
import Konva from 'konva';

import { rectsIntersect } from '../../pages/project/tabs/canvas/canvas-utils';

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

  /** Attach the transformer to the given Konva node and redraw. */
  selectNode(node: Konva.Node): void {
    const transformer = this.renderer.transformer;
    if (!transformer) return;
    // Background images can be picked in the objects sidebar, but must never
    // grow transform handles — they are moved by detaching them first.
    transformer.nodes(node.getAttr('inkBackground') === true ? [] : [node]);
    this.renderer.selectionLayer?.batchDraw();
  }

  /**
   * Attach the transformer to several objects at once. Objects without a node
   * yet are skipped, so a pasted group is picked up once it has rendered.
   */
  selectNodes(objectIds: readonly string[]): void {
    const transformer = this.renderer.transformer;
    if (!transformer) return;
    const nodes = objectIds.flatMap(id => {
      const node = this.renderer.konvaNodes.get(id);
      return node ? [node] : [];
    });
    const attached = transformer.nodes();
    if (
      attached.length === nodes.length &&
      nodes.every(node => attached.includes(node))
    ) {
      return;
    }
    transformer.nodes(nodes);
    this.renderer.selectionLayer?.batchDraw();
  }

  /**
   * Select all Konva nodes whose bounding box intersects the given rect.
   * Objects on hidden or locked layers can't be edited, so they are left out.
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
    const transformer = this.renderer.transformer;
    if (!transformer) return;

    const selected: Konva.Node[] = [];
    const searchLayers: Konva.Layer[] = [...this.renderer.konvaLayers.values()];
    // Pins live on the annotations overlay but can be selected with the rest.
    if (this.renderer.annotationsLayer) {
      searchLayers.push(this.renderer.annotationsLayer);
    }
    for (const kLayer of searchLayers) {
      if (!kLayer.visible() || kLayer.getAttr('inkLocked') === true) continue;
      kLayer.getChildren().forEach(child => {
        if ((child as Konva.Node).getAttr('inkBackground') === true) return;
        if (child.visible() && matches(child, kLayer)) selected.push(child);
      });
    }

    transformer.nodes(selected);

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

  /** Clear transformer selection and redraw the selection layer. */
  clearSelection(): void {
    this.renderer.transformer?.nodes([]);
    this.renderer.selectionLayer?.batchDraw();
  }

  /**
   * Remove the object with the given id. Relationship cleanup for linked
   * objects happens inside CanvasService.removeObjects.
   */
  deleteObject(objectId: string): void {
    this.canvasService.removeObject(objectId);
  }

  /**
   * The given objects that are not on a locked or hidden layer. Pins belong to
   * no layer, so they always count.
   */
  editableIds(objectIds: readonly string[]): string[] {
    const config = this.canvasService.activeConfig();
    const closed = new Set(
      config?.layers.filter(l => l.locked || !l.visible).map(l => l.id)
    );
    const kept = new Set(
      config?.objects
        .filter(o => o.type !== 'pin' && closed.has(o.layerId))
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
