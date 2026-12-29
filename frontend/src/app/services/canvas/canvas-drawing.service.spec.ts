import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { buildInkOutline, straightenPath } from '@inkweld/canvas';
import {
  type CanvasConfig,
  type CanvasImage,
  type CanvasLayer,
  type CanvasObject,
  type CanvasPath,
  type CanvasPin,
  type CanvasShape,
  type CanvasText,
  type CanvasTool,
  type CanvasToolSettings,
  LIGHT_PAGE,
} from '@models/canvas.model';
import Konva from 'konva';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { CanvasService } from './canvas.service';
import {
  CanvasDrawingService,
  type DrawingHandlers,
} from './canvas-drawing.service';
import { CanvasRendererService } from './canvas-renderer.service';

// jsdom does not implement canvas.getContext('2d'). Stub it so Konva works.
function makeCanvas2dStub() {
  return {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    measureText: vi.fn(() => ({
      width: 0,
      actualBoundingBoxAscent: 0,
      actualBoundingBoxDescent: 0,
    })),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    arcTo: vi.fn(),
    ellipse: vi.fn(),
    rect: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    rotate: vi.fn(),
    translate: vi.fn(),
    transform: vi.fn(),
    setTransform: vi.fn(),
    resetTransform: vi.fn(),
    drawImage: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createPattern: vi.fn(() => null),
    clip: vi.fn(),
    isPointInPath: vi.fn(() => false),
    isPointInStroke: vi.fn(() => false),
    putImageData: vi.fn(),
    getImageData: vi.fn(() => ({
      data: new Uint8ClampedArray(0),
      width: 0,
      height: 0,
    })),
    createImageData: vi.fn(() => ({
      data: new Uint8ClampedArray(0),
      width: 0,
      height: 0,
    })),
    setLineDash: vi.fn(),
    getLineDash: vi.fn(() => []),
    canvas: { width: 300, height: 150 },
    shadowBlur: 0,
    shadowColor: '',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    lineWidth: 1,
    lineCap: 'butt' as CanvasLineCap,
    lineJoin: 'miter' as CanvasLineJoin,
    miterLimit: 10,
    font: '10px sans-serif',
    textAlign: 'start' as CanvasTextAlign,
    textBaseline: 'alphabetic' as CanvasTextBaseline,
    direction: 'ltr' as CanvasDirection,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over' as GlobalCompositeOperation,
  };
}

beforeAll(() => {
  const proto = HTMLCanvasElement.prototype as unknown as {
    getContext: (type: string) => unknown;
  };
  proto.getContext = (type: string) =>
    type === '2d' ? makeCanvas2dStub() : null;
});

const baseSettings: CanvasToolSettings = {
  stroke: '#000',
  fill: '#fff',
  fillEnabled: false,
  opacity: 1,
  strokeWidth: 2,
  tension: 0,
  pressure: false,
  eraserSize: 10,
  shapeType: 'rect',
} as CanvasToolSettings;

interface FakeLayer {
  add: ReturnType<typeof vi.fn>;
  batchDraw: ReturnType<typeof vi.fn>;
}

function makeLayer(): FakeLayer {
  return { add: vi.fn(), batchDraw: vi.fn() };
}

describe('CanvasDrawingService', () => {
  let service: CanvasDrawingService;
  let canvasSvc: {
    addObject: ReturnType<typeof vi.fn>;
    removeObjects: ReturnType<typeof vi.fn>;
    activeConfig: ReturnType<typeof vi.fn>;
  };
  let renderer: {
    konvaLayers: Map<string, FakeLayer>;
    selectionLayer: FakeLayer | null;
    previewLayer: FakeLayer | null;
    konvaNodes: Map<string, Konva.Node>;
    stage: unknown;
  };
  let pointer = signal<{ x: number; y: number } | null>({ x: 10, y: 20 });
  let handlers: DrawingHandlers;

  beforeEach(() => {
    canvasSvc = {
      addObject: vi.fn(),
      removeObjects: vi.fn(),
      activeConfig: vi.fn(() => null),
    };
    renderer = {
      konvaLayers: new Map([['L1', makeLayer()]]),
      selectionLayer: makeLayer(),
      previewLayer: makeLayer(),
      konvaNodes: new Map<string, Konva.Node>(),
      stage: null,
    };
    pointer = signal<{ x: number; y: number } | null>({ x: 10, y: 20 });
    handlers = {
      ensureLayer: () => 'L1',
      pointer: () => pointer(),
      onRectSelect: vi.fn() as DrawingHandlers['onRectSelect'],
      onClearSelection: vi.fn() as DrawingHandlers['onClearSelection'],
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        CanvasDrawingService,
        { provide: CanvasService, useValue: canvasSvc },
        { provide: CanvasRendererService, useValue: renderer },
      ],
    });
    service = TestBed.inject(CanvasDrawingService);
  });

  describe('start()', () => {
    it.each(['select', 'pan', 'pin', 'text'] as const)(
      'returns false for non-drawing tool %s',
      tool => {
        expect(service.start(tool, baseSettings, handlers)).toBe(false);
        expect(service.isDrawing()).toBe(false);
      }
    );

    it('returns true but stays idle when there is no active layer', () => {
      handlers = { ...handlers, ensureLayer: () => '' };
      expect(service.start('draw', baseSettings, handlers)).toBe(true);
      expect(service.isDrawing()).toBe(false);
    });

    it('returns true but stays idle when there is no pointer', () => {
      pointer.set(null);
      expect(service.start('draw', baseSettings, handlers)).toBe(true);
      expect(service.isDrawing()).toBe(false);
    });

    it('returns true but stays idle when the layer id has no Konva layer', () => {
      renderer.konvaLayers.clear();
      expect(service.start('draw', baseSettings, handlers)).toBe(true);
      expect(service.isDrawing()).toBe(false);
    });

    it.each<{
      label: string;
      tool: CanvasTool;
      shapeType: CanvasToolSettings['shapeType'] | undefined;
    }>([
      { label: 'free-draw', tool: 'draw', shapeType: undefined },
      { label: 'line-draw', tool: 'line', shapeType: undefined },
      { label: 'shape rect-draw', tool: 'shape', shapeType: 'rect' },
      { label: 'shape ellipse-draw', tool: 'shape', shapeType: 'ellipse' },
      { label: 'shape arrow-draw', tool: 'shape', shapeType: 'arrow' },
      { label: 'shape line-draw', tool: 'shape', shapeType: 'line' },
    ])('starts $label and sets isDrawing true', ({ tool, shapeType }) => {
      const settings =
        shapeType === undefined ? baseSettings : { ...baseSettings, shapeType };
      expect(service.start(tool, settings, handlers)).toBe(true);
      expect(service.isDrawing()).toBe(true);
    });

    it('starts rectSelect and sets isDrawing true', () => {
      expect(service.start('rectSelect', baseSettings, handlers)).toBe(true);
      expect(service.isDrawing()).toBe(true);
    });

    it('rectSelect with null pointer does not set isDrawing', () => {
      pointer.set(null);
      service.start('rectSelect', baseSettings, handlers);
      expect(service.isDrawing()).toBe(false);
    });

    it('rectSelect with null selectionLayer does not throw', () => {
      renderer.selectionLayer = null;
      pointer.set({ x: 5, y: 5 });
      service.start('rectSelect', baseSettings, handlers);
      expect(service.isDrawing()).toBe(true);
    });

    it('takes back the mark of a palm that touched before the pen', () => {
      service.start('draw', baseSettings, handlers);
      const [palm] = renderer.previewLayer!.add.mock.calls[0] as [Konva.Line];
      const destroy = vi.spyOn(palm, 'destroy');

      service.start('draw', baseSettings, handlers);

      expect(destroy).toHaveBeenCalledTimes(1);
      expect(service.isDrawing()).toBe(true);
    });
  });

  describe('move()', () => {
    it('no-ops when pointer is null', () => {
      service.start('line', baseSettings, handlers);
      pointer.set(null);
      service.move('line', baseSettings, handlers);
      service.end('line', baseSettings, handlers);
      expect(canvasSvc.addObject).not.toHaveBeenCalled();
    });
  });

  describe('end()', () => {
    describe('free-draw', () => {
      it('calls addObject when path has enough points', () => {
        service.start('draw', baseSettings, handlers);
        pointer.set({ x: 20, y: 30 });
        service.move('draw', baseSettings, handlers);
        pointer.set({ x: 40, y: 50 });
        service.move('draw', baseSettings, handlers);
        service.end('draw', baseSettings, handlers);
        expect(canvasSvc.addObject).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'path', layerId: 'L1' })
        );
        expect(service.isDrawing()).toBe(false);
      });

      it('does not call addObject when no layer at end', () => {
        service.start('draw', baseSettings, handlers);
        pointer.set({ x: 20, y: 30 });
        service.move('draw', baseSettings, handlers);
        pointer.set({ x: 40, y: 50 });
        service.move('draw', baseSettings, handlers);
        // remove layer before end
        handlers = { ...handlers, ensureLayer: () => '' };
        service.end('draw', baseSettings, handlers);
        expect(canvasSvc.addObject).not.toHaveBeenCalled();
      });
    });

    describe('line-draw', () => {
      it('calls addObject with type path when line is long enough', () => {
        service.start('line', baseSettings, handlers);
        pointer.set({ x: 100, y: 100 });
        service.move('line', baseSettings, handlers);
        service.end('line', baseSettings, handlers);
        expect(canvasSvc.addObject).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'path', layerId: 'L1' })
        );
        expect(service.isDrawing()).toBe(false);
      });

      it('does not call addObject when line is too short', () => {
        service.start('line', baseSettings, handlers);
        // pointer stays at (10,20) — line is zero length
        service.end('line', baseSettings, handlers);
        expect(canvasSvc.addObject).not.toHaveBeenCalled();
        expect(service.isDrawing()).toBe(false);
      });
    });

    describe('shape draw – arrow/line (line-based)', () => {
      it('calls addObject with type shape for arrow when long enough', () => {
        service.start(
          'shape',
          { ...baseSettings, shapeType: 'arrow' },
          handlers
        );
        pointer.set({ x: 100, y: 100 });
        service.move(
          'shape',
          { ...baseSettings, shapeType: 'arrow' },
          handlers
        );
        service.end('shape', { ...baseSettings, shapeType: 'arrow' }, handlers);
        expect(canvasSvc.addObject).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'shape', shapeType: 'arrow' })
        );
        expect(service.isDrawing()).toBe(false);
      });

      it('calls addObject with type shape for line-shape when long enough', () => {
        service.start(
          'shape',
          { ...baseSettings, shapeType: 'line' },
          handlers
        );
        pointer.set({ x: 100, y: 100 });
        service.move('shape', { ...baseSettings, shapeType: 'line' }, handlers);
        service.end('shape', { ...baseSettings, shapeType: 'line' }, handlers);
        expect(canvasSvc.addObject).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'shape', shapeType: 'line' })
        );
      });

      it('does not call addObject for arrow when too short', () => {
        service.start(
          'shape',
          { ...baseSettings, shapeType: 'arrow' },
          handlers
        );
        service.end('shape', { ...baseSettings, shapeType: 'arrow' }, handlers);
        expect(canvasSvc.addObject).not.toHaveBeenCalled();
      });
    });

    it.each([
      ['a rectangle by its corner', 'rect' as const, { x: 10, y: 20 }],
      ['an ellipse by its centre', 'ellipse' as const, { x: 60, y: 50 }],
    ])('places %s', (_label, shapeType, place) => {
      const settings = { ...baseSettings, shapeType };
      service.start('shape', settings, handlers);
      pointer.set({ x: 110, y: 80 });
      service.move('shape', settings, handlers);
      service.end('shape', settings, handlers);
      expect(canvasSvc.addObject).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ shapeType, ...place, width: 100, height: 60 })
      );
    });

    describe('shape draw – ellipse (rect-based)', () => {
      it('calls addObject with type shape for ellipse when big enough', () => {
        service.start(
          'shape',
          { ...baseSettings, shapeType: 'ellipse' },
          handlers
        );
        pointer.set({ x: 100, y: 100 });
        service.move(
          'shape',
          { ...baseSettings, shapeType: 'ellipse' },
          handlers
        );
        service.end(
          'shape',
          { ...baseSettings, shapeType: 'ellipse' },
          handlers
        );
        expect(canvasSvc.addObject).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'shape', shapeType: 'ellipse' })
        );
        expect(service.isDrawing()).toBe(false);
      });

      it('does not call addObject for ellipse when too small', () => {
        service.start(
          'shape',
          { ...baseSettings, shapeType: 'ellipse' },
          handlers
        );
        pointer.set({ x: 11, y: 21 }); // only 1px move
        service.move(
          'shape',
          { ...baseSettings, shapeType: 'ellipse' },
          handlers
        );
        service.end(
          'shape',
          { ...baseSettings, shapeType: 'ellipse' },
          handlers
        );
        expect(canvasSvc.addObject).not.toHaveBeenCalled();
      });
    });

    describe('shape draw – rect', () => {
      it('calls addObject with type shape for rect when big enough', () => {
        service.start(
          'shape',
          { ...baseSettings, shapeType: 'rect' },
          handlers
        );
        pointer.set({ x: 100, y: 100 });
        service.move('shape', { ...baseSettings, shapeType: 'rect' }, handlers);
        service.end('shape', { ...baseSettings, shapeType: 'rect' }, handlers);
        expect(canvasSvc.addObject).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'shape', shapeType: 'rect' })
        );
        expect(service.isDrawing()).toBe(false);
      });

      it('does not call addObject for rect when too small', () => {
        service.start(
          'shape',
          { ...baseSettings, shapeType: 'rect' },
          handlers
        );
        pointer.set({ x: 11, y: 21 }); // only 1px move
        service.move('shape', { ...baseSettings, shapeType: 'rect' }, handlers);
        service.end('shape', { ...baseSettings, shapeType: 'rect' }, handlers);
        expect(canvasSvc.addObject).not.toHaveBeenCalled();
      });
    });

    describe('rectSelect', () => {
      it('calls onRectSelect when rect is big enough', () => {
        service.start('rectSelect', baseSettings, handlers);
        pointer.set({ x: 60, y: 70 });
        service.move('rectSelect', baseSettings, handlers);
        service.end('rectSelect', baseSettings, handlers);
        expect(handlers.onRectSelect).toHaveBeenCalledWith(
          expect.objectContaining({
            width: expect.any(Number),
            height: expect.any(Number),
          })
        );
        expect(service.isDrawing()).toBe(false);
      });

      it('calls onClearSelection when rect is too small', () => {
        service.start('rectSelect', baseSettings, handlers);
        // pointer stays at (10,20) — no move, width/height = 0
        service.end('rectSelect', baseSettings, handlers);
        expect(handlers.onClearSelection).toHaveBeenCalled();
        expect(service.isDrawing()).toBe(false);
      });
    });
  });

  describe('tells a drag from a click by its length on the screen', () => {
    type Added = CanvasShape | CanvasPath;

    /** What a drag by so many pixels adds at a zoom. */
    function dragAt(
      zoom: number,
      tool: CanvasTool,
      [across, down]: [number, number],
      shapeType: CanvasToolSettings['shapeType'] = 'rect'
    ): Added | undefined {
      const settings = { ...baseSettings, shapeType };
      renderer.stage = { scaleX: () => zoom };
      canvasSvc.addObject.mockClear();
      pointer.set({ x: 10, y: 20 });
      service.start(tool, settings, handlers);
      pointer.set({ x: 10 + across / zoom, y: 20 + down / zoom });
      service.move(tool, settings, handlers);
      const kept = service.end(tool, settings, handlers);
      const added = canvasSvc.addObject.mock.calls[0]?.[0] as Added | undefined;
      expect(kept).toBe(!!added);
      return added;
    }

    it.each([
      ['rect', 8],
      ['ellipse', 8],
      ['rect', 0.1],
      ['ellipse', 0.1],
    ] as const)('keeps a small %s at a zoom of %d', (shapeType, zoom) => {
      const added = dragAt(zoom, 'shape', [32, 24], shapeType);
      expect(added).toMatchObject({ width: 32 / zoom, height: 24 / zoom });
    });

    it.each([
      ['line', undefined],
      ['shape', 'arrow'],
      ['shape', 'line'],
    ] as const)('keeps a short line of the tool %s, %s', (tool, shapeType) => {
      expect(dragAt(8, tool, [32, 0], shapeType)?.points).toEqual([0, 0, 4, 0]);
    });

    it.each(['rect', 'ellipse', 'arrow', 'line'] as const)(
      'takes a trembling click with %s for a click',
      shapeType => {
        expect(dragAt(0.1, 'shape', [3, 3], shapeType)).toBeUndefined();
        expect(dragAt(8, 'shape', [3, 3], shapeType)).toBeUndefined();
      }
    );

    it('keeps a bar that is flat, and high enough to be pulled larger', () => {
      expect(dragAt(1, 'shape', [300, 4])).toMatchObject({
        width: 300,
        height: 4,
      });
      expect(dragAt(4, 'shape', [0, 300])).toMatchObject({
        width: 0.25,
        height: 75,
      });
    });

    it.each([
      [8, 3, true],
      [8, 1, false],
      [0.1, 1, false],
      [0.1, 3, true],
    ])(
      'at a zoom of %d a rectangle of %d pixels selects: %s',
      (zoom, pixels, selects) => {
        renderer.stage = { scaleX: () => zoom };
        service.start('rectSelect', baseSettings, handlers);
        pointer.set({ x: 10 + pixels / zoom, y: 20 });
        service.move('rectSelect', baseSettings, handlers);
        expect(service.end('rectSelect', baseSettings, handlers)).toBe(selects);
        expect(handlers.onRectSelect).toHaveBeenCalledTimes(selects ? 1 : 0);
      }
    );
  });

  describe('end() reports whether it committed', () => {
    it('is true after dragging a selection rectangle', () => {
      service.start('rectSelect', baseSettings, handlers);
      pointer.set({ x: 60, y: 70 });
      service.move('rectSelect', baseSettings, handlers);
      expect(service.end('rectSelect', baseSettings, handlers)).toBe(true);

      service.start('rectSelect', baseSettings, handlers);
      expect(service.end('rectSelect', baseSettings, handlers)).toBe(false);
    });

    it('is true after a shape drag big enough to keep', () => {
      const settings = { ...baseSettings, shapeType: 'ellipse' as const };
      service.start('shape', settings, handlers);
      pointer.set({ x: 100, y: 100 });
      service.move('shape', settings, handlers);

      expect(service.end('shape', settings, handlers)).toBe(true);
    });

    it('is false when the drag was too small to keep', () => {
      const settings = { ...baseSettings, shapeType: 'ellipse' as const };
      service.start('shape', settings, handlers);
      pointer.set({ x: 11, y: 21 });
      service.move('shape', settings, handlers);

      expect(service.end('shape', settings, handlers)).toBe(false);
    });

    it('is true after a committed freehand stroke', () => {
      service.start('draw', baseSettings, handlers);
      pointer.set({ x: 40, y: 50 });
      service.move('draw', baseSettings, handlers);
      pointer.set({ x: 80, y: 90 });
      service.move('draw', baseSettings, handlers);

      expect(service.end('draw', baseSettings, handlers)).toBe(true);
    });

    it('is true after a committed line', () => {
      service.start('line', baseSettings, handlers);
      pointer.set({ x: 100, y: 100 });
      service.move('line', baseSettings, handlers);

      expect(service.end('line', baseSettings, handlers)).toBe(true);
    });

    it('is false for an eraser sweep', () => {
      service.start('eraser', baseSettings, handlers);
      expect(service.end('eraser', baseSettings, handlers)).toBe(false);
    });

    it('is true for a rect-select, which switches tools itself', () => {
      service.start('rectSelect', baseSettings, handlers);
      pointer.set({ x: 90, y: 90 });
      service.move('rectSelect', baseSettings, handlers);
      expect(service.end('rectSelect', baseSettings, handlers)).toBe(true);
    });

    it('is false when nothing was in progress', () => {
      expect(service.end('shape', baseSettings, handlers)).toBe(false);
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // Stroke capture
  // ───────────────────────────────────────────────────────────────────────

  describe('freehand sampling', () => {
    /**
     * Draw a stroke through `path` and return the persisted object. Points may
     * carry a third element: the stylus pressure reported at that sample.
     */
    function drawThrough(
      points: [number, number][] | [number, number, number][],
      settings: CanvasToolSettings = baseSettings
    ): CanvasPath {
      const input = (p: number[]) =>
        p.length > 2
          ? { pressure: p[2], pointerType: 'pen' }
          : { pointerType: 'mouse' };

      pointer.set({ x: points[0][0], y: points[0][1] });
      service.start('draw', settings, handlers, input(points[0]));
      for (const p of points.slice(1)) {
        pointer.set({ x: p[0], y: p[1] });
        service.move('draw', settings, handlers, input(p));
      }
      service.end('draw', settings, handlers);
      return canvasSvc.addObject.mock.calls.at(-1)?.[0] as CanvasPath;
    }

    it('ignores samples closer than the minimum distance', () => {
      const path = drawThrough([
        [0, 0],
        [0.2, 0],
        [0.4, 0],
        [60, 0],
      ]);
      // The two sub-pixel samples are dropped, the far one is kept.
      expect(path.points).toEqual([0, 0, 60, 0]);
    });

    it('simplifies collinear samples away', () => {
      const path = drawThrough([
        [0, 0],
        [10, 0],
        [20, 0],
        [30, 0],
        [40, 0],
      ]);
      expect(path.points).toEqual([0, 0, 40, 0]);
    });

    it('keeps points that carry the shape of the stroke', () => {
      const path = drawThrough([
        [0, 0],
        [20, 40],
        [40, 0],
      ]);
      expect(path.points).toHaveLength(6);
    });

    it('stores points relative to the object origin', () => {
      const path = drawThrough([
        [100, 200],
        [140, 260],
        [180, 200],
      ]);
      expect(path.x).toBe(100);
      expect(path.y).toBe(200);
      expect(path.points[0]).toBe(0);
      expect(path.points[1]).toBe(0);
      expect(Math.min(...path.points)).toBeGreaterThanOrEqual(0);
    });

    it('rounds coordinates to two decimals', () => {
      const path = drawThrough([
        [0, 0],
        [10.123456, 20.987654],
        [30.5, 0],
      ]);
      for (const value of path.points) {
        expect(Number(value.toFixed(2))).toBe(value);
      }
    });

    it('records no pressures when the pressure setting is off', () => {
      const path = drawThrough([
        [0, 0],
        [30, 30],
        [60, 0],
      ]);
      expect(path.pressures).toBeUndefined();
      expect(path.tension).toBe(baseSettings.tension);
    });

    it('keeps the pressure swell on a geometrically straight stroke', () => {
      const settings = { ...baseSettings, pressure: true };
      // A dead-straight line whose pressure builds to a peak and fades.
      const points: [number, number, number][] = [];
      for (let i = 0; i <= 20; i++) {
        points.push([i * 10, 0, 0.1 + Math.sin((i / 20) * Math.PI) * 0.9]);
      }

      const path = drawThrough(points, settings);

      // Geometry alone would collapse this to two points and lose the swell.
      expect(path.points.length / 2).toBeGreaterThan(2);
      const widest = Math.max(...(path.pressures ?? []));
      const thinnest = Math.min(...(path.pressures ?? []));
      expect(widest - thinnest).toBeGreaterThan(0.3);
    });

    it('still collapses a straight stroke drawn at a steady pressure', () => {
      const settings = { ...baseSettings, pressure: true };
      const points: [number, number, number][] = [];
      for (let i = 0; i <= 20; i++) points.push([i * 10, 0, 0.6]);

      expect(drawThrough(points, settings).points).toEqual([0, 0, 200, 0]);
    });

    it('records one pressure per point when pressure is on', () => {
      const settings = { ...baseSettings, pressure: true, tension: 0.4 };
      const path = drawThrough(
        [
          [0, 0],
          [30, 40],
          [60, 0],
        ],
        settings
      );
      expect(path.pressures).toBeDefined();
      expect(path.pressures).toHaveLength(path.points.length / 2);
    });

    /** The line on the canvas while the stroke is being drawn. */
    const preview = () =>
      renderer.previewLayer?.add.mock.calls.at(-1)?.[0] as Konva.Line;

    /** How far the canvas draws a stored path from a place, at the least. */
    function gapTo(path: CanvasPath, [x, y]: [number, number]): number {
      const line = straightenPath(path.points, path.tension);
      let nearest = Infinity;
      for (let i = 0; i < line.length - 2; i += 2) {
        const [fromX, fromY, toX, toY] = line.slice(i, i + 4);
        const [dx, dy] = [toX - fromX, toY - fromY];
        const [awayX, awayY] = [x - path.x - fromX, y - path.y - fromY];
        const along = (awayX * dx + awayY * dy) / (dx * dx + dy * dy || 1);
        const share = Math.min(Math.max(along, 0), 1);
        const gap = Math.hypot(awayX - dx * share, awayY - dy * share);
        nearest = Math.min(nearest, gap);
      }
      return nearest;
    }

    /** Places that a hand passes on straight ways between corners. */
    function handAlong(corners: [number, number][]): [number, number][] {
      return corners.flatMap(([x, y], i) => {
        const [nextX, nextY] = corners[i + 1] ?? [x, y];
        const steps = Math.round(Math.hypot(nextX - x, nextY - y) / 5) || 1;
        return Array.from({ length: steps }, (_, step): [number, number] => [
          x + ((nextX - x) * step) / steps,
          y + ((nextY - y) * step) / steps,
        ]);
      });
    }

    const HOUSE = handAlong([
      [0, 100],
      [0, 40],
      [50, 0],
      [100, 40],
      [100, 100],
      [0, 100],
    ]);

    describe.each([true, false])('smoothing, with pressure %s', pressure => {
      const smoothing = (tension: number) => ({
        ...baseSettings,
        pressure,
        tension,
      });

      it('curves the line up to the default, and no more after it', () => {
        expect(drawThrough(HOUSE, smoothing(0)).tension).toBe(0);
        expect(drawThrough(HOUSE, smoothing(0.2)).tension).toBe(0.2);
        expect(drawThrough(HOUSE, smoothing(0.35)).tension).toBe(0.35);
        expect(drawThrough(HOUSE, smoothing(1)).tension).toBe(0.35);
      });

      it('keeps the walls of a house straight', () => {
        const path = drawThrough(HOUSE, smoothing(0.35));
        const gaps = HOUSE.map(place => gapTo(path, place));
        expect(Math.max(...gaps)).toBeLessThan(0.3);
        // Without storing each of the places
        expect(path.points.length / 2).toBeLessThan(HOUSE.length / 2);
      });

      it('evens out a shaky hand past the default', () => {
        const shaky = Array.from({ length: 60 }, (_, i): [number, number] => [
          i * 5,
          i % 2 ? 2 : -2,
        ]);
        /** How far from its middle the line still goes. */
        const wobble = (tension: number) => {
          const { points } = drawThrough(shaky, smoothing(tension));
          const heights = points
            .filter((_, i) => i % 2 === 1)
            .filter((_, i, all) => i > 3 && i < all.length - 4);
          return Math.max(...heights) - Math.min(...heights);
        };
        expect(wobble(0.35)).toBe(4);
        expect(wobble(0.7)).toBeLessThan(2);
        expect(wobble(1)).toBeLessThan(0.7);

        const { points } = drawThrough(shaky, smoothing(1));
        expect(points.slice(0, 2)).toEqual([0, 0]);
        expect(points.slice(-2)).toEqual([295, 4]);
      });

      it('evens out as much at every zoom', () => {
        /** What is left of a corner after 40 px on the screen each way. */
        const cornerAt = (zoom: number) => {
          renderer.stage = { scaleX: () => zoom };
          const corner = handAlong([
            [0, 0],
            [40, 0],
            [40, 40],
          ]).map(([x, y]): [number, number] => [x / zoom, y / zoom]);
          const path = drawThrough(corner, smoothing(1));
          return gapTo(path, [40 / zoom, 0]) * zoom;
        };
        expect(cornerAt(1)).toBeGreaterThan(3);
        expect(cornerAt(5)).toBeCloseTo(cornerAt(1), 0);
        expect(cornerAt(0.2)).toBeCloseTo(cornerAt(1), 0);
      });

      it('shows while drawing what is stored in the end', () => {
        const settings = smoothing(0.8);
        const path = drawThrough(HOUSE, settings);
        const { points, tension } = preview().getAttrs();
        const drawn = pressure
          ? (points as number[])
          : straightenPath(points as number[], tension ?? 0);
        const stored = pressure
          ? buildInkOutline(
              path.points,
              path.pressures ?? [],
              path.strokeWidth,
              path.tension
            )
          : straightenPath(path.points, path.tension);
        // Both reach equally far to every side
        const reach = (line: number[], axis: 0 | 1, most: 1 | -1) =>
          Math.max(...line.filter((_, i) => i % 2 === axis).map(v => v * most));
        for (const most of [1, -1] as const) {
          expect(reach(drawn, 0, most)).toBeCloseTo(
            reach(stored, 0, most) + path.x * most,
            0
          );
          expect(reach(drawn, 1, most)).toBeCloseTo(
            reach(stored, 1, most) + path.y * most,
            0
          );
        }
        expect(preview().tension()).toBe(pressure ? 0 : 0.35);
      });
    });

    it('stays as close to the hand with a thick pen as with a thin one', () => {
      const circle = Array.from({ length: 73 }, (_, i): [number, number] => [
        60 * Math.cos((i * Math.PI) / 36),
        60 * Math.sin((i * Math.PI) / 36),
      ]);
      for (const strokeWidth of [2, 48]) {
        const settings = { ...baseSettings, strokeWidth, tension: 0.35 };
        const path = drawThrough(circle, settings);
        const gaps = circle.map(place => gapTo(path, place));
        expect(Math.max(...gaps)).toBeLessThan(0.6);
      }
    });

    it('keeps the edges of a thick pen where they were drawn', () => {
      const swell = Array.from(
        { length: 41 },
        (_, i): [number, number, number] => [
          i * 10,
          0,
          0.65 + 0.3 * Math.sin(i / 4),
        ]
      );
      const settings = { ...baseSettings, pressure: true, strokeWidth: 60 };
      const path = drawThrough(swell, settings);
      const stored = buildInkOutline(path.points, path.pressures ?? [], 60);

      /** How far the ink reaches down on a line across the stroke. */
      const reachAt = (outline: number[], x: number) => {
        const closed = [...outline, ...outline.slice(0, 2)];
        let reach = 0;
        for (let i = 0; i < closed.length - 2; i += 2) {
          const [fromX, fromY, toX, toY] = closed.slice(i, i + 4);
          if (fromX > x === toX > x) continue;
          const share = (x - fromX) / (toX - fromX);
          reach = Math.max(reach, fromY + (toY - fromY) * share);
        }
        return reach;
      };
      const gaps = swell.slice(1, -1).map(([x]) => {
        const drawn = reachAt(preview().points(), x);
        return Math.abs(drawn - reachAt(stored, x));
      });
      expect(Math.max(...gaps)).toBeLessThan(0.7);
      expect(path.points.length / 2).toBeLessThan(swell.length);
    });

    describe('with places that the pointer passed between two events', () => {
      /** Draw from one event to the next, `passed` in px on the screen. */
      function jump(
        to: [number, number],
        passed: [number, number][],
        settings: CanvasToolSettings = baseSettings
      ): CanvasPath {
        pointer.set({ x: 0, y: 0 });
        const input = { pointerType: 'pen', pressure: 0.2 };
        service.start('draw', settings, handlers, input);
        pointer.set({ x: to[0], y: to[1] });
        service.move('draw', settings, handlers, {
          pointerType: 'pen',
          pressure: 1,
          passed: passed.map(([dx, dy]) => ({ dx, dy })),
        });
        service.end('draw', settings, handlers);
        return canvasSvc.addObject.mock.calls.at(-1)?.[0] as CanvasPath;
      }

      it('draws a line through them', () => {
        const passed: [number, number][] = [
          [-40, 30],
          [-20, 30],
          [0, 0],
        ];
        expect(jump([60, 0], passed).points).toEqual([
          0, 0, 20, 30, 40, 30, 60, 0,
        ]);
        expect(jump([60, 0], []).points).toEqual([0, 0, 60, 0]);
      });

      it('finds them at every zoom', () => {
        renderer.stage = { scaleX: () => 4 };
        const { points } = jump([15, 0], [[-40, 32]]);
        expect(points).toEqual([0, 0, 5, 8, 15, 0]);
      });

      it('takes only what bends the line, and ends at the pointer', () => {
        const straight = Array.from({ length: 50 }, (_, i) => i - 49);
        jump(
          [60, 0],
          straight.map((dx): [number, number] => [dx, 0])
        );
        expect(preview().points()).toEqual([0, 0, 60, 0]);
      });

      it('changes the width evenly along the way', () => {
        const settings = { ...baseSettings, pressure: true };
        // A quarter, and three quarters of the way
        const passed: [number, number][] = [
          [-40, 30],
          [-40, -30],
        ];
        const { points, pressures } = jump([40, 0], passed, settings);
        expect(points).toEqual([0, 30, 0, 60, 0, 0, 40, 30]);
        const [first, second, third, last] = pressures ?? [];
        expect(first).toBe(0.2);
        expect(last).toBe(0.56);
        const way = 30 + 60 + 50;
        expect(second).toBeCloseTo(0.2 + (0.36 * 30) / way, 1);
        expect(third).toBeCloseTo(0.2 + (0.36 * 90) / way, 1);
      });
    });
  });

  describe('a tap with the pen', () => {
    const dot = () => canvasSvc.addObject.mock.calls[0][0] as CanvasPath;

    it.each([true, false])('makes a dot, with pressure %s', pressure => {
      const settings = { ...baseSettings, pressure, tension: 0.4 };
      service.start('draw', settings, handlers, { pointerType: 'mouse' });
      expect(service.end('draw', settings, handlers)).toBe(true);

      expect(canvasSvc.addObject).toHaveBeenCalledTimes(1);
      // Two points, because older versions don't export a path of one
      expect(dot()).toMatchObject({ x: 10, y: 20, points: [0, 0, 0, 0] });
      // A line without a length has no ink, an outline has
      expect(dot().pressures).toEqual([1, 1]);
      expect(service.isDrawing()).toBe(false);
    });

    it('makes a dot as wide as the pen was pressed hardest', () => {
      const settings = { ...baseSettings, pressure: true };
      const press = (pressure: number) => ({ pressure, pointerType: 'pen' });
      service.start('draw', settings, handlers, press(0.05));
      for (const pressure of [0.3, 0.62, 0.4]) {
        service.move('draw', settings, handlers, press(pressure));
      }
      service.end('draw', settings, handlers);
      expect(dot().pressures).toEqual([0.62, 0.62]);
    });

    it('starts a stroke as lightly as the pen came down', () => {
      const settings = { ...baseSettings, pressure: true };
      const press = (pressure: number) => ({ pressure, pointerType: 'pen' });
      service.start('draw', settings, handlers, press(0.05));
      service.move('draw', settings, handlers, press(0.9));
      pointer.set({ x: 100, y: 20 });
      service.move('draw', settings, handlers, press(0.9));
      service.end('draw', settings, handlers);
      expect(dot().pressures?.[0]).toBe(0.05);
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // Modifier constraints
  // ───────────────────────────────────────────────────────────────────────

  describe('polygon pen', () => {
    function clickAt(x: number, y: number): boolean {
      pointer.set({ x, y });
      return service.addPolygonVertex(baseSettings, handlers);
    }

    it('collects vertices and reports drawing in progress', () => {
      clickAt(0, 0);
      clickAt(100, 0);
      expect(service.isDrawing()).toBe(true);
      expect(canvasSvc.addObject).not.toHaveBeenCalled();
    });

    it('closes when clicking the first vertex with three points down', () => {
      clickAt(0, 0);
      clickAt(100, 0);
      clickAt(100, 80);
      const committed = clickAt(2, 2); // within the close threshold of (0,0)
      expect(committed).toBe(true);

      const obj = canvasSvc.addObject.mock.calls[0][0];
      expect(obj.type).toBe('shape');
      expect(obj.shapeType).toBe('polygon');
      expect(obj.x).toBe(0);
      expect(obj.y).toBe(0);
      expect(obj.width).toBe(100);
      expect(obj.height).toBe(80);
      expect(obj.points).toEqual([0, 0, 100, 0, 100, 80]);
      // fillEnabled is false in baseSettings
      expect(obj.fill).toBeUndefined();
      expect(service.isDrawing()).toBe(false);
    });

    it('finishPolygon commits an in-progress loop (double-click path)', () => {
      clickAt(0, 0);
      clickAt(50, 0);
      clickAt(50, 50);
      const committed = service.finishPolygon(baseSettings, handlers);
      expect(committed).toBe(true);
      expect(canvasSvc.addObject).toHaveBeenCalledTimes(1);
    });

    it('abandons loops with fewer than three vertices', () => {
      clickAt(0, 0);
      clickAt(50, 0);
      expect(service.finishPolygon(baseSettings, handlers)).toBe(false);
      expect(canvasSvc.addObject).not.toHaveBeenCalled();
      expect(service.isDrawing()).toBe(false);
    });

    it('a second click on the last vertex closes the loop (double-click)', () => {
      clickAt(0, 0);
      clickAt(50, 0);
      clickAt(50, 50);
      const committed = clickAt(50, 51); // double-click echo on the last vertex
      expect(committed).toBe(true);
      const obj = canvasSvc.addObject.mock.calls[0][0];
      expect(obj.points).toEqual([0, 0, 50, 0, 50, 50]);
    });

    it('a click on the first vertex with only two vertices is ignored', () => {
      clickAt(0, 0);
      clickAt(50, 0);
      // Landing back on the first vertex must not append a duplicate that
      // could then commit a degenerate two-vertex loop.
      expect(clickAt(2, 2)).toBe(false);
      expect(clickAt(1, 1)).toBe(false);
      expect(canvasSvc.addObject).not.toHaveBeenCalled();
      expect(service.isDrawing()).toBe(true);
    });

    it('a repeat click with too few vertices is ignored, not a close', () => {
      clickAt(0, 0);
      clickAt(50, 0);
      expect(clickAt(50, 1)).toBe(false);
      expect(canvasSvc.addObject).not.toHaveBeenCalled();
      expect(service.isDrawing()).toBe(true);
    });

    it('cancel clears the in-progress loop', () => {
      clickAt(0, 0);
      clickAt(50, 0);
      service.cancel();
      expect(service.isDrawing()).toBe(false);
      expect(service.finishPolygon(baseSettings, handlers)).toBe(false);
    });

    /** The outline as it is drawn, and the mark at its first corner. */
    function preview() {
      const [[outline], [mark]] = renderer.previewLayer!.add.mock.calls as [
        [Konva.Line],
        [Konva.Circle],
      ];
      return { outline, mark };
    }

    it('is no stroke that has to be finished before the map can be moved', () => {
      expect(service.isTracing()).toBe(false);
      clickAt(0, 0);
      expect(service.isTracing()).toBe(true);
      expect(service.isDrawing()).toBe(true);
      expect(service.isPressed()).toBe(false);

      service.start('line', baseSettings, handlers);
      expect(service.isPressed()).toBe(true);
    });

    it('takes corners back one by one and sets them again', () => {
      clickAt(0, 0);
      clickAt(50, 0);
      clickAt(50, 50);
      clickAt(80, 90);
      expect(service.canRestoreVertex()).toBe(false);

      service.takeBackVertex();
      service.takeBackVertex();
      // It ends at the last corner that is left, not at the pointer.
      expect(preview().outline.points()).toEqual([0, 0, 50, 0]);
      service.updatePolygonCursor({ x: 60, y: 10 });
      expect(preview().outline.points()).toEqual([0, 0, 50, 0, 60, 10]);

      service.restoreVertex();
      expect(preview().outline.points()).toEqual([0, 0, 50, 0, 50, 50]);
      expect(service.canRestoreVertex()).toBe(true);
      service.finishPolygon(baseSettings, handlers);
      expect(canvasSvc.addObject.mock.calls[0][0].points).toEqual([
        0, 0, 50, 0, 50, 50,
      ]);
      expect(service.canRestoreVertex()).toBe(false);
    });

    it('forgets the corners that were taken back when another one is set', () => {
      clickAt(0, 0);
      clickAt(50, 0);
      clickAt(50, 50);
      service.takeBackVertex();
      clickAt(70, 70);

      expect(service.canRestoreVertex()).toBe(false);
      service.restoreVertex();
      service.finishPolygon(baseSettings, handlers);
      expect(canvasSvc.addObject.mock.calls[0][0].points).toEqual([
        0, 0, 50, 0, 70, 70,
      ]);
    });

    it('is over when its first corner is taken back', () => {
      clickAt(0, 0);
      clickAt(50, 0);
      const destroy = vi.spyOn(preview().outline, 'destroy');

      service.takeBackVertex();
      service.takeBackVertex();

      expect(service.isTracing()).toBe(false);
      expect(service.canRestoreVertex()).toBe(false);
      expect(destroy).toHaveBeenCalledTimes(1);
    });

    it('marks the first corner as large as the place that closes it', () => {
      renderer.stage = { scaleX: () => 1 };
      clickAt(0, 0);
      expect(preview().mark.radius()).toBe(5);

      renderer.stage = { scaleX: () => 4 };
      service.updatePolygonCursor({ x: 60, y: 10 });
      expect(preview().mark.radius()).toBe(1.25);
    });

    it('keeps the corners when a second finger zooms in between', () => {
      clickAt(0, 0);
      clickAt(50, 0);
      service.cancelStroke();
      clickAt(50, 50);
      expect(service.finishPolygon(baseSettings, handlers)).toBe(true);
      expect(canvasSvc.addObject.mock.calls[0][0].points).toEqual([
        0, 0, 50, 0, 50, 50,
      ]);
    });
  });

  describe('constrainLine', () => {
    const start = { x: 0, y: 0 };

    it('passes the point through without shift', () => {
      const end = { x: 10, y: 3 };
      expect(CanvasDrawingService.constrainLine(start, end)).toEqual(end);
    });

    it('snaps a near-horizontal drag flat', () => {
      const result = CanvasDrawingService.constrainLine(
        start,
        { x: 100, y: 4 },
        { shiftKey: true }
      );
      expect(result.y).toBeCloseTo(0, 6);
      expect(result.x).toBeCloseTo(Math.hypot(100, 4), 6);
    });

    it('snaps to 45 degrees', () => {
      const result = CanvasDrawingService.constrainLine(
        start,
        { x: 100, y: 96 },
        { shiftKey: true }
      );
      expect(result.x).toBeCloseTo(result.y, 6);
    });

    it('preserves the drag length', () => {
      const result = CanvasDrawingService.constrainLine(
        start,
        { x: 30, y: 42 },
        { shiftKey: true }
      );
      expect(Math.hypot(result.x, result.y)).toBeCloseTo(Math.hypot(30, 42), 6);
    });

    it('handles a zero-length drag', () => {
      const result = CanvasDrawingService.constrainLine(start, start, {
        shiftKey: true,
      });
      expect(result).toEqual(start);
    });
  });

  describe('constrainBox', () => {
    const start = { x: 10, y: 10 };

    it('builds a box from the drag corners', () => {
      expect(
        CanvasDrawingService.constrainBox(start, { x: 40, y: 30 })
      ).toEqual({ x: 10, y: 10, width: 30, height: 20 });
    });

    it('normalizes a drag towards the origin', () => {
      expect(CanvasDrawingService.constrainBox(start, { x: 0, y: 0 })).toEqual({
        x: 0,
        y: 0,
        width: 10,
        height: 10,
      });
    });

    it('forces a square with shift', () => {
      const box = CanvasDrawingService.constrainBox(
        start,
        { x: 60, y: 30 },
        { shiftKey: true }
      );
      expect(box.width).toBe(box.height);
      expect(box.width).toBe(50);
    });

    it('grows from the centre with alt', () => {
      const box = CanvasDrawingService.constrainBox(
        start,
        { x: 40, y: 30 },
        { altKey: true }
      );
      expect(box).toEqual({ x: -20, y: -10, width: 60, height: 40 });
    });

    it('combines shift and alt into a centred square', () => {
      const box = CanvasDrawingService.constrainBox(
        start,
        { x: 60, y: 30 },
        { shiftKey: true, altKey: true }
      );
      expect(box.width).toBe(box.height);
      expect(box.x).toBe(start.x - box.width / 2);
      expect(box.y).toBe(start.y - box.height / 2);
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // Eraser
  // ───────────────────────────────────────────────────────────────────────

  describe('eraser', () => {
    const layer = (extra: Partial<CanvasLayer> = {}): CanvasLayer => ({
      id: 'L1',
      name: 'Layer 1',
      visible: true,
      locked: false,
      opacity: 1,
      order: 0,
      ...extra,
    });

    /** Put objects on the canvas, with nodes that can show a preview. */
    function seedCanvas(objects: CanvasObject[], layers = [layer()]): void {
      const config: CanvasConfig = {
        ...LIGHT_PAGE,
        elementId: 'e1',
        layers,
        objects,
      };
      canvasSvc.activeConfig.mockReturnValue(config);
      for (const { id, opacity } of objects) {
        renderer.konvaNodes.set(id, new Konva.Rect({ id, opacity }));
      }
    }

    const base = {
      layerId: 'L1',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
    };

    /** A line from (0, 0) to (100, 0), unless told otherwise. */
    const stroke = (extra: Partial<CanvasPath> = {}): CanvasPath => ({
      ...base,
      id: 'stroke',
      type: 'path',
      points: [0, 0, 100, 0],
      stroke: '#000',
      strokeWidth: 4,
      closed: false,
      tension: 0,
      ...extra,
    });

    /** 600 by 400, around the stroke. */
    const box = {
      ...base,
      x: -300,
      y: -200,
      width: 600,
      height: 400,
    };
    const picture = (extra: Partial<CanvasImage> = {}): CanvasImage => ({
      ...box,
      id: 'picture',
      type: 'image',
      src: 'media://map',
      ...extra,
    });
    const field = (extra: Partial<CanvasShape> = {}): CanvasShape => ({
      ...box,
      id: 'field',
      type: 'shape',
      shapeType: 'rect',
      stroke: '#000',
      strokeWidth: 4,
      fill: '#336699',
      ...extra,
    });

    /** Press the eraser down, take it from place to place, and let go. */
    function wipe(...places: [number, number][]): void {
      const [[x, y], ...way] = places;
      pointer.set({ x, y });
      service.start('eraser', baseSettings, handlers);
      for (const [nextX, nextY] of way) {
        pointer.set({ x: nextX, y: nextY });
        service.move('eraser', baseSettings, handlers);
      }
      service.end('eraser', baseSettings, handlers);
    }

    /** The ids that were removed, all at once. */
    function erased(): string[] {
      expect(canvasSvc.removeObjects.mock.calls.length).toBeLessThan(2);
      return (canvasSvc.removeObjects.mock.calls[0]?.[0] ?? []) as string[];
    }

    it('marks the object under the pointer and removes it on release', () => {
      seedCanvas([stroke()]);
      pointer.set({ x: 50, y: 0 });

      expect(service.start('eraser', baseSettings, handlers)).toBe(true);
      expect(service.isDrawing()).toBe(true);
      expect(renderer.konvaNodes.get('stroke')?.opacity()).toBeLessThan(1);
      expect(canvasSvc.removeObjects).not.toHaveBeenCalled();

      service.end('eraser', baseSettings, handlers);
      expect(erased()).toEqual(['stroke']);
      expect(service.isDrawing()).toBe(false);
    });

    it('shows what it has marked again when the wipe is given up', () => {
      seedCanvas([stroke({ opacity: 0.8 }), stroke({ id: 'b' })]);
      pointer.set({ x: 50, y: 0 });
      service.start('eraser', baseSettings, handlers);
      service.cancel();

      expect(renderer.konvaNodes.get('stroke')?.opacity()).toBe(0.8);
      expect(renderer.konvaNodes.get('b')?.opacity()).toBe(1);
      service.end('eraser', baseSettings, handlers);
      expect(erased()).toEqual([]);
    });

    it('collects everything swept in one gesture into a single removal', () => {
      seedCanvas([
        stroke({ id: 'a' }),
        stroke({ id: 'b', y: 200 }),
        stroke({ id: 'far', y: 500 }),
      ]);
      wipe([50, 0], [50, 100], [50, 200]);
      expect(erased()).toEqual(['a', 'b']);
    });

    it('takes the strokes between two places that are far apart', () => {
      const hatching = [0, 1, 2, 3, 4, 5].map(i =>
        stroke({ id: `s${i}`, y: i * 40 })
      );
      seedCanvas(hatching);
      wipe([50, -30], [60, 170]);
      expect(erased().sort()).toEqual(['s0', 's1', 's2', 's3', 's4']);
    });

    it('takes nothing between leaving the canvas and coming back', () => {
      seedCanvas([stroke({ id: 'a' }), stroke({ id: 'b', y: 400 })]);
      pointer.set({ x: 50, y: 0 });
      service.start('eraser', baseSettings, handlers);
      service.pointerLeft();
      pointer.set({ x: 50, y: 800 });
      service.move('eraser', baseSettings, handlers);
      service.end('eraser', baseSettings, handlers);
      expect(erased()).toEqual(['a']);
      // Nothing to forget while the eraser is not in use
      expect(() => service.pointerLeft()).not.toThrow();
    });

    it.each<[string, CanvasObject]>([
      ['the picture that a stroke was drawn on', picture()],
      ['a filled shape under the stroke', field()],
      ['a border around the stroke', field({ fill: undefined })],
      [
        'an arrow whose box the stroke is in',
        field({ shapeType: 'arrow', points: [0, 0, 600, 400], y: -100 }),
      ],
    ])('leaves %s', (_what, below) => {
      seedCanvas([below, stroke()]);
      // As a hand does it, it starts and ends beside the stroke
      wipe([50, -30], [55, 30]);
      expect(erased()).toEqual(['stroke']);
      canvasSvc.removeObjects.mockClear();
      wipe([50, 0]);
      expect(erased()).toEqual(['stroke']);
    });

    it.each<[string, CanvasObject]>([
      ['picture', picture()],
      ['filled shape', field()],
    ])('takes a %s with a click on it, not with a wipe', (_what, obj) => {
      seedCanvas([stroke({ id: 'hidden' }), obj]);
      wipe([-150, 100], [-100, 100]);
      expect(erased()).toEqual([]);
      // A hand trembles
      wipe([-150, 100], [-148, 101]);
      expect(erased()).toEqual([obj.id]);
    });

    it('measures the trembling of a click on the screen', () => {
      seedCanvas([picture()]);
      renderer.stage = { scaleX: () => 8 };
      wipe([-150, 100], [-148, 101]);
      expect(erased()).toEqual([]);
      renderer.stage = { scaleX: () => 0.1 };
      wipe([-150, 100], [-130, 100]);
      expect(erased()).toEqual(['picture']);
    });

    it('takes the topmost of what lies under a click', () => {
      const back = layer({ id: 'back', order: 0 });
      const front = layer({ id: 'front', order: 1 });
      // The front one comes first in the list, and the layers are not in order
      seedCanvas(
        [
          field({ id: 'top', layerId: 'front' }),
          picture({ id: 'bottom', layerId: 'back' }),
        ],
        [front, back]
      );
      wipe([-150, 100]);
      expect(erased()).toEqual(['top']);
    });

    it.each<[string, CanvasObject, Partial<CanvasLayer>]>([
      ['a locked picture', picture({ locked: true }), {}],
      ['a background', picture({ isBackground: true }), {}],
      ['a picture on a locked layer', picture(), { locked: true }],
    ])('takes nothing with a click on %s', (_what, top, extra) => {
      seedCanvas(
        [{ ...top, layerId: 'front' }, field({ id: 'below' })],
        [layer(), layer({ id: 'front', order: 1, ...extra })]
      );
      wipe([-150, 100]);
      expect(erased()).toEqual([]);
    });

    it('takes a shape on a background, whichever was there first', () => {
      seedCanvas([field(), picture({ isBackground: true })]);
      wipe([-150, 100]);
      expect(erased()).toEqual(['field']);
    });

    it('goes by which layer is in front, not by which comes first', () => {
      const behind = { layerId: 'behind' };
      const layers = [layer({ id: 'behind' }), layer({ order: 1 })];
      seedCanvas([field(), stroke(behind)], layers);
      wipe([50, -20], [50, 20]);
      expect(erased()).toEqual([]);

      seedCanvas([stroke(), field(behind)], layers);
      wipe([50, -20], [50, 20]);
      expect(erased()).toEqual(['stroke']);
    });

    it('leaves what a filled shape hides, until that shape goes', () => {
      seedCanvas([stroke(), field()]);
      wipe([50, -30], [50, 30]);
      expect(erased()).toEqual([]);
      // Over the edge of the shape, which fades then and shows the stroke
      wipe([50, 230], [50, 190], [50, 30], [50, -30]);
      expect(erased()).toEqual(['field', 'stroke']);
    });

    it('takes what can be seen through a faded shape or a picture', () => {
      seedCanvas([stroke(), field({ opacity: 0.5 }), picture()]);
      wipe([50, -30], [50, 30]);
      expect(erased()).toEqual(['stroke']);
    });

    it('takes a text that it touches', () => {
      const text: CanvasText = {
        ...base,
        id: 'text',
        type: 'text',
        text: 'Rivendell',
        fontSize: 20,
        fontFamily: 'Arial',
        fontStyle: 'normal',
        fill: '#000',
        width: 0,
        align: 'left',
      };
      const context = makeCanvas2dStub();
      context.measureText.mockImplementation(((words: string) => ({
        width: words.length * 10,
      })) as never);
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
        context as never
      );
      seedCanvas([text]);
      wipe([80, -30], [80, 30]);
      expect(erased()).toEqual(['text']);
      vi.restoreAllMocks();
    });

    it.each<[string, CanvasObject, Partial<CanvasLayer>]>([
      ['a locked object', stroke({ locked: true }), {}],
      ['a hidden object', stroke({ visible: false }), {}],
      ['a locked layer', stroke(), { locked: true }],
      ['a hidden layer', stroke(), { visible: false }],
      ['an object that is far away', stroke({ y: 500 }), {}],
      [
        'a pin',
        { ...base, id: 'pin', type: 'pin', label: 'Bree' } as CanvasPin,
        {},
      ],
    ])('takes nothing of %s', (_what, obj, extra) => {
      seedCanvas([obj], [layer(extra)]);
      wipe([50, 0]);
      wipe([50, -30], [50, 30]);
      expect(erased()).toEqual([]);
    });

    it('does nothing without a pointer', () => {
      seedCanvas([stroke(), picture()]);
      pointer.set(null);

      service.start('eraser', baseSettings, handlers);
      service.move('eraser', baseSettings, handlers);
      service.end('eraser', baseSettings, handlers);
      expect(canvasSvc.removeObjects).not.toHaveBeenCalled();
    });
  });

  // ───────────────────────────────────────────────────────────────────────
  // Cancellation
  // ───────────────────────────────────────────────────────────────────────

  describe('cancel()', () => {
    it('is safe when nothing is in progress', () => {
      expect(() => service.cancel()).not.toThrow();
      expect(service.isDrawing()).toBe(false);
    });

    it('throws away an in-progress stroke', () => {
      service.start('draw', baseSettings, handlers);
      pointer.set({ x: 90, y: 90 });
      service.move('draw', baseSettings, handlers);

      service.cancel();
      expect(service.isDrawing()).toBe(false);
      expect(canvasSvc.addObject).not.toHaveBeenCalled();
    });

    it('throws away an in-progress shape', () => {
      service.start('shape', baseSettings, handlers);
      service.cancel();
      expect(service.isDrawing()).toBe(false);
      expect(canvasSvc.addObject).not.toHaveBeenCalled();
    });

    it('drops a rect-select without selecting', () => {
      service.start('rectSelect', baseSettings, handlers);
      service.cancel();
      expect(service.isDrawing()).toBe(false);
      expect(handlers.onRectSelect).not.toHaveBeenCalled();
    });
  });
});
