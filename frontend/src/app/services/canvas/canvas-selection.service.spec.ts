import { TestBed } from '@angular/core/testing';
import { CanvasService } from '@services/canvas/canvas.service';
import { CanvasRendererService } from '@services/canvas/canvas-renderer.service';
import type Konva from 'konva';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { CanvasSelectionService } from './canvas-selection.service';

interface MockLayer {
  getChildren: () => MockNode[];
  visible: () => boolean;
  getAttr: (key: string) => unknown;
}

function makeLayer(
  children: MockNode[],
  { visible = true, locked = false } = {}
): MockLayer {
  return {
    getChildren: () => children,
    visible: () => visible,
    getAttr: key => (key === 'inkLocked' ? locked : undefined),
  };
}

interface MockNode {
  visible?: () => boolean;
  id: () => string;
  parent: MockNode | null;
  getClientRect?: () => { x: number; y: number; width: number; height: number };
  getAttr?: (key: string) => unknown;
}

function makeNode(
  id: string,
  rect: { x: number; y: number; width: number; height: number },
  parent: MockNode | null = null
): MockNode {
  return {
    id: () => id,
    parent,
    getClientRect: () => rect,
    getAttr: () => undefined,
    visible: () => true,
  };
}

describe('CanvasSelectionService', () => {
  let service: CanvasSelectionService;
  let transformerNodes: ReturnType<typeof vi.fn>;
  let selectionBatchDraw: ReturnType<typeof vi.fn>;
  let removeObject: ReturnType<typeof vi.fn>;
  let getIntersection: ReturnType<typeof vi.fn>;
  let getPointerPosition: ReturnType<typeof vi.fn>;
  let konvaNodes: Map<string, MockNode>;
  let konvaLayers: Map<string, MockLayer>;
  let annotationsLayer: MockLayer | null;
  let activeConfigSig: {
    layers?: { id: string; locked: boolean; visible: boolean }[];
    objects: { id: string; type: string; layerId?: string }[];
  } | null;

  beforeEach(() => {
    transformerNodes = vi.fn();
    selectionBatchDraw = vi.fn();
    removeObject = vi.fn();
    getIntersection = vi.fn();
    getPointerPosition = vi.fn();
    konvaNodes = new Map();
    konvaLayers = new Map();
    annotationsLayer = null;
    activeConfigSig = { objects: [] };

    const renderer = {
      get transformer() {
        return { nodes: transformerNodes } as unknown as Konva.Transformer;
      },
      get selectionLayer() {
        return { batchDraw: selectionBatchDraw } as unknown as Konva.Layer;
      },
      get stage() {
        return {
          getIntersection,
          getPointerPosition,
        } as unknown as Konva.Stage;
      },
      get konvaNodes() {
        return konvaNodes;
      },
      get konvaLayers() {
        return konvaLayers;
      },
      get annotationsLayer() {
        return annotationsLayer;
      },
    };

    const canvasService = {
      activeConfig: () => activeConfigSig,
      removeObject,
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        CanvasSelectionService,
        { provide: CanvasRendererService, useValue: renderer },
        { provide: CanvasService, useValue: canvasService },
      ],
    });

    service = TestBed.inject(CanvasSelectionService);
  });

  it('selectNode attaches transformer and redraws', () => {
    const node = {
      id: () => 'n1',
      getAttr: () => undefined,
    } as unknown as Konva.Node;
    service.selectNode(node);
    expect(transformerNodes).toHaveBeenCalledWith([node]);
    expect(selectionBatchDraw).toHaveBeenCalled();
  });

  it('selectNode skips transformer for background images', () => {
    const node = {
      id: () => 'bg1',
      getAttr: (key: string) => (key === 'inkBackground' ? true : undefined),
    } as unknown as Konva.Node;
    service.selectNode(node);
    expect(transformerNodes).toHaveBeenCalledWith([]);
  });

  it('selectNodesInRect with single match notifies onSingleSelected', () => {
    const node = makeNode('a', { x: 0, y: 0, width: 10, height: 10 });
    konvaLayers.set('layer-1', makeLayer([node]));
    const onSingleSelected = vi.fn();
    const onMultiSelected = vi.fn();
    const onCleared = vi.fn();
    service.selectNodesInRect(
      { x: 0, y: 0, width: 5, height: 5 },
      { onSingleSelected, onMultiSelected, onCleared }
    );
    expect(transformerNodes).toHaveBeenCalledWith([node]);
    expect(onSingleSelected).toHaveBeenCalledWith('a');
    expect(onCleared).not.toHaveBeenCalled();
  });

  it('selectNodesInRect with multiple matches reports them all', () => {
    const a = makeNode('a', { x: 0, y: 0, width: 10, height: 10 });
    const b = makeNode('b', { x: 5, y: 5, width: 10, height: 10 });
    konvaLayers.set('layer-1', makeLayer([a, b]));
    const onSingleSelected = vi.fn();
    const onMultiSelected = vi.fn();
    const onCleared = vi.fn();
    service.selectNodesInRect(
      { x: 0, y: 0, width: 20, height: 20 },
      { onSingleSelected, onMultiSelected, onCleared }
    );
    expect(transformerNodes).toHaveBeenCalledWith([a, b]);
    expect(onMultiSelected).toHaveBeenCalledWith(['a', 'b']);
    expect(onCleared).not.toHaveBeenCalled();
    expect(onSingleSelected).not.toHaveBeenCalled();
  });

  it('selectNodesInRect passes over hidden and locked layers', () => {
    const rect = { x: 0, y: 0, width: 10, height: 10 };
    konvaLayers.set(
      'hidden',
      makeLayer([makeNode('a', rect)], { visible: false })
    );
    konvaLayers.set(
      'locked',
      makeLayer([makeNode('b', rect)], { locked: true })
    );
    konvaLayers.set('open', makeLayer([makeNode('c', rect)]));
    const callbacks = {
      onSingleSelected: vi.fn(),
      onMultiSelected: vi.fn(),
      onCleared: vi.fn(),
    };
    service.selectNodesInRect(rect, callbacks);
    expect(callbacks.onSingleSelected).toHaveBeenCalledWith('c');
    expect(callbacks.onMultiSelected).not.toHaveBeenCalled();
  });

  it('selectAll takes everything that a rectangle could, and pins', () => {
    const rect = { x: -500, y: 9000, width: 10, height: 10 };
    const node = (id: string) => makeNode(id, rect);
    const backdrop = {
      ...node('backdrop'),
      getAttr: (key: string) => key === 'inkBackground',
    };
    const invisible = { ...node('invisible'), visible: () => false };
    konvaLayers.set('one', makeLayer([backdrop, node('a'), invisible]));
    konvaLayers.set('hidden', makeLayer([node('b')], { visible: false }));
    konvaLayers.set('locked', makeLayer([node('c')], { locked: true }));
    konvaLayers.set('two', makeLayer([node('d')]));
    annotationsLayer = makeLayer([node('pin')]);
    const callbacks = {
      onSingleSelected: vi.fn(),
      onMultiSelected: vi.fn(),
      onCleared: vi.fn(),
    };

    service.selectAll(callbacks);
    expect(callbacks.onMultiSelected).toHaveBeenCalledWith(['a', 'd', 'pin']);

    konvaLayers.clear();
    annotationsLayer = null;
    service.selectAll(callbacks);
    expect(callbacks.onCleared).toHaveBeenCalledTimes(1);
    expect(transformerNodes).toHaveBeenLastCalledWith([]);
  });

  it('selectNodesInRect with no match notifies onCleared and clears nodes', () => {
    konvaLayers.set('layer-1', makeLayer([]));
    const onSingleSelected = vi.fn();
    const onMultiSelected = vi.fn();
    const onCleared = vi.fn();
    service.selectNodesInRect(
      { x: 0, y: 0, width: 1, height: 1 },
      { onSingleSelected, onMultiSelected, onCleared }
    );
    expect(transformerNodes).toHaveBeenCalledWith([]);
    expect(onCleared).toHaveBeenCalled();
  });

  it('selectObjectAtPointer invokes onSelect when intersection is known', () => {
    const node = { id: () => 'obj-1', parent: null } as unknown as Konva.Node;
    konvaNodes.set('obj-1', node);
    getPointerPosition.mockReturnValue({ x: 1, y: 1 });
    getIntersection.mockReturnValue(node);
    const onSelect = vi.fn();
    service.selectObjectAtPointer({ onSelect });
    expect(onSelect).toHaveBeenCalledWith('obj-1');
  });

  it('selectObjectAtPointer does nothing when no intersection', () => {
    getPointerPosition.mockReturnValue({ x: 1, y: 1 });
    getIntersection.mockReturnValue(null);
    const onSelect = vi.fn();
    service.selectObjectAtPointer({ onSelect });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('selectObjectAtPointer does nothing when pointer position is null', () => {
    getPointerPosition.mockReturnValue(null);
    const onSelect = vi.fn();
    service.selectObjectAtPointer({ onSelect });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('clearSelection clears transformer nodes and redraws', () => {
    service.clearSelection();
    expect(transformerNodes).toHaveBeenCalledWith([]);
    expect(selectionBatchDraw).toHaveBeenCalled();
  });

  it('deleteObject removes the object', () => {
    activeConfigSig = { objects: [{ id: 'o1', type: 'shape' }] };
    service.deleteObject('o1');
    expect(removeObject).toHaveBeenCalledWith('o1');
  });

  it('deleteObject still removes object if not in active config', () => {
    activeConfigSig = { objects: [] };
    service.deleteObject('missing');
    expect(removeObject).toHaveBeenCalledWith('missing');
  });

  it('leaves out objects on locked or hidden layers, but never pins', () => {
    activeConfigSig = {
      layers: [
        { id: 'open', locked: false, visible: true },
        { id: 'locked', locked: true, visible: true },
        { id: 'hidden', locked: false, visible: false },
      ],
      objects: [
        { id: 'a', type: 'shape', layerId: 'open' },
        { id: 'b', type: 'shape', layerId: 'locked' },
        { id: 'c', type: 'image', layerId: 'hidden' },
        { id: 'd', type: 'pin', layerId: 'locked' },
      ],
    };
    expect(service.editableIds(['a', 'b', 'c', 'd'])).toEqual(['a', 'd']);
  });
});
