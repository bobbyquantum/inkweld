import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { buildInkOutline } from '@inkweld/canvas';
import type {
  CanvasFrame,
  CanvasImage,
  CanvasLayer,
  CanvasObject,
  CanvasPath,
  CanvasPin,
  CanvasShape,
  CanvasText,
} from '@models/canvas.model';
import { LoggerService } from '@services/core/logger.service';
import { SetupService } from '@services/core/setup.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { ProjectStateService } from '@services/project/project-state.service';
import Konva from 'konva';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { makeCanvas2dStub } from '../../../testing/canvas-2d-stub';
import { pullHandle } from '../../../testing/pull-handle';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { CanvasService } from './canvas.service';
import type { CanvasNodeHandlers } from './canvas-renderer.service';
import { CanvasRendererService } from './canvas-renderer.service';

// ─── Helpers ────────────────────────────────────────────────────────────────

const baseObj = {
  id: 'o1',
  layerId: 'L1',
  x: 10,
  y: 20,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  visible: true,
  locked: false,
};

const makeText = (overrides: Partial<CanvasText> = {}): CanvasText => ({
  ...baseObj,
  type: 'text',
  text: 'Hello',
  fontSize: 14,
  fontFamily: 'Arial',
  fontStyle: 'normal',
  fill: '#000',
  width: 0,
  align: 'left',
  ...overrides,
});

const makePath = (overrides: Partial<CanvasPath> = {}): CanvasPath => ({
  ...baseObj,
  type: 'path',
  points: [0, 0, 10, 10],
  stroke: '#000',
  strokeWidth: 2,
  closed: false,
  tension: 0.5,
  ...overrides,
});

const makeShape = (shapeType: CanvasShape['shapeType']): CanvasShape => ({
  ...baseObj,
  type: 'shape',
  shapeType,
  width: 100,
  height: 50,
  stroke: '#000',
  strokeWidth: 1,
});

const makePin = (overrides: Partial<CanvasPin> = {}): CanvasPin => ({
  ...baseObj,
  type: 'pin',
  label: 'Pin 1',
  icon: 'star',
  color: '#f00',
  ...overrides,
});

const makeImage = (overrides: Partial<CanvasImage> = {}): CanvasImage => ({
  ...baseObj,
  type: 'image',
  src: 'https://example.com/img.jpg',
  width: 200,
  height: 100,
  ...overrides,
});

const makeLayer = (overrides: Partial<CanvasLayer> = {}): CanvasLayer => ({
  id: 'L1',
  name: 'Layer 1',
  visible: true,
  locked: false,
  opacity: 1,
  order: 0,
  ...overrides,
});

const makeHandlers = (): CanvasNodeHandlers => ({
  onSelect: vi.fn(),
  onSelectKonvaNode: vi.fn(),
  onGestureCancel: vi.fn(),
  onDragEnd: vi.fn(),
  onTransformEnd: vi.fn(),
  onDblClickText: vi.fn(),
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('CanvasRendererService', () => {
  let service: CanvasRendererService;
  let mockProjectState: any;
  let mockLocalStorage: any;
  let mockLogger: any;
  let mockSetup: any;
  let mockMediaSync: any;

  beforeAll(() => {
    // Install a minimal 2D context stub so Konva node constructors work in jsdom.
    (HTMLCanvasElement.prototype as any).getContext = function (type: string) {
      if (type === '2d') return makeCanvas2dStub();
      return null;
    };
  });

  beforeEach(() => {
    mockProjectState = { project: signal(null), canWrite: signal(true) };
    mockLocalStorage = { getMediaUrl: vi.fn() };
    mockLogger = { warn: vi.fn() };
    mockSetup = { getMode: vi.fn(() => 'server') };
    mockMediaSync = { fetchMissingMedia: vi.fn().mockResolvedValue(false) };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        CanvasRendererService,
        { provide: CanvasService, useValue: { activeConfig: signal(null) } },
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: LocalStorageService, useValue: mockLocalStorage },
        { provide: LoggerService, useValue: mockLogger },
        { provide: SetupService, useValue: mockSetup },
        { provide: MediaSyncService, useValue: mockMediaSync },
      ],
    });
    service = TestBed.inject(CanvasRendererService);
  });

  // ─── getCanvasPointerPosition ────────────────────────────────────────────

  describe('getCanvasPointerPosition', () => {
    it('returns null when stage is not initialised', () => {
      expect(service.getCanvasPointerPosition()).toBeNull();
    });
  });

  // ─── getViewportCenter ───────────────────────────────────────────────────

  describe('getViewportCenter', () => {
    it('returns {x:0, y:0} when stage is not initialised', () => {
      expect(service.getViewportCenter()).toEqual({ x: 0, y: 0 });
    });
  });

  // ─── resolveImageSrc ─────────────────────────────────────────────────────

  describe('resolveImageSrc', () => {
    it('returns src unchanged for a plain https URL', async () => {
      const result = await service.resolveImageSrc(
        'https://example.com/img.png'
      );
      expect(result).toBe('https://example.com/img.png');
    });

    it('returns src unchanged for a data: URL', async () => {
      const result = await service.resolveImageSrc('data:image/png;base64,abc');
      expect(result).toBe('data:image/png;base64,abc');
    });

    it('returns empty string when media URL but no project loaded', async () => {
      const result = await service.resolveImageSrc('media://abc123');
      expect(result).toBe('');
      expect(mockLogger.warn).toHaveBeenCalled();
    });

    describe('when this browser does not have the media yet', () => {
      beforeEach(() => {
        mockProjectState.project = signal({
          username: 'alice',
          slug: 'myproject',
        });
      });

      it('fetches it from the server, such as an image an agent placed', async () => {
        mockLocalStorage.getMediaUrl
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce('blob:http://localhost/fetched');
        mockMediaSync.fetchMissingMedia.mockResolvedValue(true);

        const result = await service.resolveImageSrc('media://img-1.png');

        expect(result).toBe('blob:http://localhost/fetched');
        expect(mockMediaSync.fetchMissingMedia).toHaveBeenCalledWith(
          'alice/myproject',
          'img-1.png'
        );
        expect(mockLogger.warn).not.toHaveBeenCalled();
      });

      it('gives up when the server does not have it either', async () => {
        mockLocalStorage.getMediaUrl.mockResolvedValue(null);
        expect(await service.resolveImageSrc('media://gone.png')).toBe('');
        expect(mockLocalStorage.getMediaUrl).toHaveBeenCalledTimes(1);
        expect(mockLogger.warn).toHaveBeenCalled();
      });

      it('never asks a server in local mode', async () => {
        mockSetup.getMode.mockReturnValue('local');
        mockLocalStorage.getMediaUrl.mockResolvedValue(null);
        expect(await service.resolveImageSrc('media://img-1.png')).toBe('');
        expect(mockMediaSync.fetchMissingMedia).not.toHaveBeenCalled();
      });

      it('never asks a server in cloud mode', async () => {
        mockSetup.getMode.mockReturnValue('cloud');
        mockLocalStorage.getMediaUrl.mockResolvedValue(null);
        expect(await service.resolveImageSrc('media://img-1.png')).toBe('');
        expect(mockMediaSync.fetchMissingMedia).not.toHaveBeenCalled();
      });

      it('cannot ask for a reference without a filename', async () => {
        mockLocalStorage.getMediaUrl.mockResolvedValue(null);
        expect(await service.resolveImageSrc('media:img-1')).toBe('');
        expect(mockMediaSync.fetchMissingMedia).not.toHaveBeenCalled();
      });

      it('survives a failure while fetching', async () => {
        mockLocalStorage.getMediaUrl.mockResolvedValue(null);
        mockMediaSync.fetchMissingMedia.mockRejectedValue(new Error('offline'));
        expect(await service.resolveImageSrc('media://img-1.png')).toBe('');
      });

      it.each([
        'media://../x.png',
        'media://..%2fx.png',
        'media://img.png?x=1',
        'media://..',
      ])('shows no image for %j without a lookup or request', async src => {
        expect(await service.resolveImageSrc(src)).toBe('');
        expect(mockLocalStorage.getMediaUrl).not.toHaveBeenCalled();
        expect(mockMediaSync.fetchMissingMedia).not.toHaveBeenCalled();
      });
    });

    it('returns resolved URL from LocalStorage when media found', async () => {
      mockProjectState.project = signal({
        username: 'alice',
        slug: 'myproject',
      });
      mockLocalStorage.getMediaUrl.mockResolvedValue(
        'blob:http://localhost/abc'
      );
      const result = await service.resolveImageSrc('media://abc123');
      expect(result).toBe('blob:http://localhost/abc');
    });
  });

  // ─── Design fields ───────────────────────────────────────────────────────

  describe('design fields', () => {
    const base = {
      id: 'o',
      layerId: 'l',
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
    };
    const text: CanvasText = {
      ...base,
      type: 'text',
      text: 'Hello',
      fontSize: 20,
      fontFamily: 'Lato',
      fontStyle: 'bold',
      fill: '#000',
      width: 0,
      align: 'left',
    };
    const shadow = {
      color: '#123',
      blur: 8,
      offsetX: 2,
      offsetY: 3,
      opacity: 0.5,
    };

    it('turns a shadow and a blend mode into Konva attributes', () => {
      expect(
        CanvasRendererService.effectAttrs({
          ...text,
          shadow,
          blendMode: 'multiply',
        })
      ).toEqual({
        shadowEnabled: true,
        shadowColor: '#123',
        shadowBlur: 8,
        shadowOffsetX: 2,
        shadowOffsetY: 3,
        shadowOpacity: 0.5,
        shadowForStrokeEnabled: true,
        globalCompositeOperation: 'multiply',
      });
    });

    it('resets them when there are none', () => {
      expect(CanvasRendererService.effectAttrs(text)).toMatchObject({
        shadowEnabled: false,
        shadowColor: undefined,
        shadowOpacity: 1,
        shadowForStrokeEnabled: false,
        globalCompositeOperation: 'source-over',
      });
    });

    it('draws text with its spacing, outline and effects', () => {
      const node = CanvasRendererService.createTextNode(
        {
          ...text,
          lineHeight: 1.5,
          letterSpacing: 4,
          stroke: '#fff',
          strokeWidth: 2,
          shadow,
          blendMode: 'screen',
        },
        { id: 'o' }
      );
      expect(node.lineHeight()).toBe(1.5);
      expect(node.letterSpacing()).toBe(4);
      expect(node.stroke()).toBe('#fff');
      expect(node.strokeWidth()).toBe(2);
      expect(node.fillAfterStrokeEnabled()).toBe(true);
      expect(node.shadowBlur()).toBe(8);
      expect(node.globalCompositeOperation()).toBe('screen');
    });

    it('updates them in place, and takes them away again', () => {
      const node = CanvasRendererService.createTextNode(
        { ...text, lineHeight: 2, letterSpacing: 4, shadow },
        { id: 'o' }
      );
      CanvasRendererService.applyStyle(node, text);
      expect(node.lineHeight()).toBe(1);
      expect(node.letterSpacing()).toBe(0);
      expect(node.shadowEnabled()).toBe(false);
    });

    it('applies effects to shapes and paths', () => {
      const rect = new Konva.Rect({ id: 'r' });
      CanvasRendererService.applyStyle(rect, {
        ...base,
        type: 'shape',
        shapeType: 'rect',
        width: 10,
        height: 10,
        stroke: '#000',
        strokeWidth: 1,
        blendMode: 'overlay',
      });
      expect(rect.globalCompositeOperation()).toBe('overlay');

      const path: CanvasPath = {
        ...base,
        type: 'path',
        points: [0, 0, 1, 1],
        stroke: '#000',
        strokeWidth: 1,
        closed: false,
        tension: 0,
      };
      const line = CanvasRendererService.createPathNode(
        { ...path, shadow },
        {}
      );
      expect(line.shadowForStrokeEnabled()).toBe(true);
      CanvasRendererService.applyStyle(line, path);
      expect(line.shadowForStrokeEnabled()).toBe(false);
    });

    it('fits a loaded picture to its box when the object changes', () => {
      const image: CanvasImage = {
        ...base,
        type: 'image',
        src: 'x',
        width: 100,
        height: 100,
        fit: 'cover',
        cornerRadius: 9,
        blendMode: 'multiply',
      };
      const picture = Object.assign(document.createElement('img'), {});
      Object.defineProperty(picture, 'naturalWidth', { value: 400 });
      Object.defineProperty(picture, 'naturalHeight', { value: 100 });
      const group = new Konva.Group();
      const kImage = new Konva.Image({ image: picture });
      group.add(kImage);

      CanvasRendererService.applyStyle(group, image);

      expect(kImage.cropX()).toBe(150);
      expect(kImage.cropWidth()).toBe(100);
      expect(kImage.cornerRadius()).toBe(9);
      expect(kImage.globalCompositeOperation()).toBe('multiply');
    });

    it("runs a polygon's gradient across its points, not its stored size", () => {
      const node = new Konva.Line();
      CanvasRendererService.applyShapeFill(node, {
        ...base,
        type: 'shape',
        shapeType: 'polygon',
        points: [100, 100, 300, 100, 300, 200],
        width: 10,
        height: 10,
        fill: 'linear-gradient(90deg, #fff, #000)',
        stroke: '#000',
        strokeWidth: 0,
      });
      expect(node.fillLinearGradientStartPoint()).toEqual({ x: 100, y: 150 });
      expect(node.fillLinearGradientEndPoint()).toEqual({ x: 300, y: 150 });
    });

    it('rounds the placeholder as well', () => {
      const group = new Konva.Group();
      const placeholder = new Konva.Rect();
      group.add(placeholder);
      CanvasRendererService.applyStyle(group, {
        ...base,
        type: 'image',
        src: 'x',
        width: 40,
        height: 30,
        cornerRadius: 5,
      });
      expect(placeholder.width()).toBe(40);
      expect(placeholder.cornerRadius()).toBe(5);
    });

    describe('web fonts', () => {
      const original = Object.getOwnPropertyDescriptor(document, 'fonts');

      function stubFonts(fonts: Partial<FontFaceSet>): void {
        Object.defineProperty(document, 'fonts', {
          configurable: true,
          value: fonts,
        });
      }

      afterEach(() => {
        if (original) Object.defineProperty(document, 'fonts', original);
        else delete (document as { fonts?: unknown }).fonts;
      });

      it('lays text out again when its font arrives', async () => {
        let arrive: (faces: FontFace[]) => void = () => {};
        const load = vi.fn(
          () =>
            new Promise<FontFace[]>(resolve => {
              arrive = resolve;
            })
        );
        stubFonts({ check: () => false, load: load });

        const node = CanvasRendererService.createTextNode(text, {});
        const relayout = vi.spyOn(
          node as unknown as { _setTextData(): void },
          '_setTextData'
        );
        expect(load).toHaveBeenCalledWith("normal bold 20px 'Lato'");

        arrive([{} as FontFace]);
        await Promise.resolve();
        await Promise.resolve();
        expect(relayout).toHaveBeenCalled();
      });

      it('leaves text alone when the font is not one it can load', async () => {
        stubFonts({
          check: () => false,
          load: vi.fn(() => Promise.resolve([])),
        });
        const node = CanvasRendererService.createTextNode(text, {});
        const relayout = vi.spyOn(
          node as unknown as { _setTextData(): void },
          '_setTextData'
        );
        await Promise.resolve();
        await Promise.resolve();
        expect(relayout).not.toHaveBeenCalled();
      });

      it('does not ask for a font that is already there', () => {
        const load = vi.fn();
        stubFonts({ check: () => true, load: load as never });
        CanvasRendererService.createTextNode(text, {});
        expect(load).not.toHaveBeenCalled();
      });

      it('survives a font that fails to load', async () => {
        stubFonts({
          check: () => false,
          load: vi.fn(() => Promise.reject(new Error('blocked'))),
        });
        expect(() =>
          CanvasRendererService.createTextNode(text, {})
        ).not.toThrow();
        await Promise.resolve();
      });
    });
  });

  // ─── getObjectStructure (static) ─────────────────────────────────────────

  describe('getObjectStructure (static)', () => {
    it('keys images by source so a new source rebuilds the node', () => {
      expect(CanvasRendererService.getObjectStructure(makeImage())).toBe(
        'image:https://example.com/img.jpg'
      );
      expect(
        CanvasRendererService.getObjectStructure(
          makeImage({ src: 'media://other' })
        )
      ).toBe('image:media://other');
    });

    it('keys shapes by their variant', () => {
      expect(CanvasRendererService.getObjectStructure(makeShape('rect'))).toBe(
        'shape:rect'
      );
      expect(
        CanvasRendererService.getObjectStructure(makeShape('ellipse'))
      ).toBe('shape:ellipse');
    });

    it('distinguishes outlined ink from a stroked polyline', () => {
      expect(CanvasRendererService.getObjectStructure(makePath())).toBe(
        'path:line'
      );
      expect(
        CanvasRendererService.getObjectStructure(
          makePath({ pressures: [1, 0.5] })
        )
      ).toBe('path:ink');
    });

    it('is stable when only appearance changes', () => {
      expect(
        CanvasRendererService.getObjectStructure(makeText({ text: 'A' }))
      ).toBe(CanvasRendererService.getObjectStructure(makeText({ text: 'B' })));
      expect(
        CanvasRendererService.getObjectStructure(makePath({ stroke: '#f00' }))
      ).toBe(CanvasRendererService.getObjectStructure(makePath()));
    });

    it('distinguishes linked from plain pins', () => {
      expect(CanvasRendererService.getObjectStructure(makePin())).toBe(
        'pin:plain'
      );
      expect(
        CanvasRendererService.getObjectStructure(
          makePin({ linkedElementId: 'el-1' })
        )
      ).toBe('pin:linked:el-1');
      // Retargeting a link must rebuild the node so its handlers follow.
      expect(
        CanvasRendererService.getObjectStructure(
          makePin({ linkedElementId: 'el-2' })
        )
      ).not.toBe(
        CanvasRendererService.getObjectStructure(
          makePin({ linkedElementId: 'el-1' })
        )
      );
    });

    it('distinguishes background from regular images', () => {
      expect(CanvasRendererService.getObjectStructure(makeImage())).not.toBe(
        CanvasRendererService.getObjectStructure(
          makeImage({ isBackground: true })
        )
      );
    });
  });

  // ─── pathAttrs (static) ──────────────────────────────────────────────────

  describe('pathAttrs (static)', () => {
    it('keeps a plain path stroked', () => {
      const attrs = CanvasRendererService.pathAttrs(
        makePath({ stroke: '#123456', strokeWidth: 3, tension: 0.4 })
      );
      expect(attrs.stroke).toBe('#123456');
      expect(attrs.strokeWidth).toBe(3);
      expect(attrs.tension).toBe(0.4);
      expect(attrs.closed).toBe(false);
      expect(attrs.fill).toBeUndefined();
    });

    it('gives thin strokes a generous hit area', () => {
      expect(
        CanvasRendererService.pathAttrs(makePath({ strokeWidth: 1 }))
          .hitStrokeWidth
      ).toBeGreaterThanOrEqual(12);
    });

    it('fills a closed path', () => {
      const attrs = CanvasRendererService.pathAttrs(
        makePath({ closed: true, fill: '#abcdef' })
      );
      expect(attrs.fill).toBe('#abcdef');
    });

    it('turns pressure ink into a filled outline', () => {
      const attrs = CanvasRendererService.pathAttrs(
        makePath({
          points: [0, 0, 50, 0],
          pressures: [1, 0.4],
          stroke: '#222222',
          strokeWidth: 8,
        })
      );
      expect(attrs.closed).toBe(true);
      expect(attrs.fill).toBe('#222222');
      expect(attrs.stroke).toBeUndefined();
      expect(attrs.strokeWidth).toBe(0);
      expect(attrs.points.length).toBeGreaterThan(4);
    });

    it('smooths pressure ink before it is outlined, and not once more', () => {
      const bend = { points: [0, 0, 50, 50, 100, 0], pressures: [1, 0.4, 1] };
      const attrs = CanvasRendererService.pathAttrs(
        makePath({ ...bend, strokeWidth: 8, tension: 0.35 })
      );
      expect(attrs.points).toEqual(
        buildInkOutline(bend.points, bend.pressures, 8, 0.35)
      );
      expect(attrs.points).not.toEqual(
        buildInkOutline(bend.points, bend.pressures, 8)
      );
      expect(attrs.tension).toBe(0);
    });
  });

  // ─── createTextNode (static) ──────────────────────────────────────────────

  describe('createTextNode (static)', () => {
    it('creates a Konva.Text with correct text', () => {
      const node = CanvasRendererService.createTextNode(makeText(), {});
      expect(node).toBeInstanceOf(Konva.Text);
      expect(node.text()).toBe('Hello');
    });

    it('fires dblclick handler when provided', () => {
      const onDblClick = vi.fn();
      const obj = makeText();
      const node = CanvasRendererService.createTextNode(obj, {}, onDblClick);
      node.fire('dblclick');
      expect(onDblClick).toHaveBeenCalledWith(obj, node);
    });

    it('does not throw without dblclick handler', () => {
      const node = CanvasRendererService.createTextNode(makeText(), {});
      expect(() => node.fire('dblclick')).not.toThrow();
    });
  });

  // ─── createPathNode (static) ──────────────────────────────────────────────

  describe('createPathNode (static)', () => {
    it('applies fill when path is closed', () => {
      const node = CanvasRendererService.createPathNode(
        makePath({ closed: true, fill: '#abc' }),
        {}
      );
      expect(node.fill()).toBe('#abc');
    });

    it('does not apply fill when path is not closed', () => {
      const node = CanvasRendererService.createPathNode(
        makePath({ closed: false, fill: '#abc' }),
        {}
      );
      expect(node.fill()).toBeFalsy();
    });
  });

  // ─── createShapeNode (static) ────────────────────────────────────────────

  describe('createShapeNode (static)', () => {
    it('rect → Konva.Rect', () => {
      expect(
        CanvasRendererService.createShapeNode(makeShape('rect'), {})
      ).toBeInstanceOf(Konva.Rect);
    });

    it('ellipse → Konva.Ellipse', () => {
      expect(
        CanvasRendererService.createShapeNode(makeShape('ellipse'), {})
      ).toBeInstanceOf(Konva.Ellipse);
    });

    it('arrow → Konva.Arrow with pointer', () => {
      const node = CanvasRendererService.createShapeNode(
        makeShape('arrow'),
        {}
      ) as Konva.Arrow;
      expect(node).toBeInstanceOf(Konva.Arrow);
      expect(node.pointerLength()).toBe(10);
    });

    it('line → Konva.Arrow without pointer', () => {
      const node = CanvasRendererService.createShapeNode(
        makeShape('line'),
        {}
      ) as Konva.Arrow;
      expect(node).toBeInstanceOf(Konva.Arrow);
      expect(node.pointerLength()).toBe(0);
    });

    it('polygon → Konva.Line closed', () => {
      const node = CanvasRendererService.createShapeNode(
        makeShape('polygon'),
        {}
      ) as Konva.Line;
      expect(node).toBeInstanceOf(Konva.Line);
      expect(node.closed()).toBe(true);
    });

    it('unknown shape type → Konva.Rect fallback', () => {
      const shape = { ...makeShape('rect'), shapeType: 'star' as any };
      expect(CanvasRendererService.createShapeNode(shape, {})).toBeInstanceOf(
        Konva.Rect
      );
    });
  });

  // ─── createPinNode (static) ──────────────────────────────────────────────

  describe('createPinNode (static)', () => {
    it('has no link badge when linkedElementId is absent', () => {
      const group = CanvasRendererService.createPinNode(makePin(), {});
      expect(group.findOne('.linkBadge')).toBeUndefined();
    });

    it('adds link badge and icon when linkedElementId is present', () => {
      const group = CanvasRendererService.createPinNode(
        makePin({ linkedElementId: 'E1' }),
        {}
      );
      expect(group.findOne('.linkBadge')).toBeDefined();
      expect(group.findOne('.linkIcon')).toBeDefined();
    });

    it('writes the name of the pin under its marker', () => {
      const group = CanvasRendererService.createPinNode(makePin(), {});
      const label = group.findOne<Konva.Text>('.pinLabel')!;
      expect(label.text()).toBe('Pin 1');
      expect(label.y()).toBeGreaterThan(12);
    });

    it('has no text for a pin without a name', () => {
      const group = CanvasRendererService.createPinNode(
        makePin({ label: ' ' }),
        {}
      );
      expect(group.findOne('.pinLabel')).toBeUndefined();
    });
  });

  // ─── updatePinLinkIndicator (static) ────────────────────────────────────

  describe('updatePinLinkIndicator (static)', () => {
    it('removes badge and icon when hasLink is false', () => {
      const group = CanvasRendererService.createPinNode(
        makePin({ linkedElementId: 'E1' }),
        {}
      );
      expect(group.findOne('.linkBadge')).toBeDefined();
      CanvasRendererService.updatePinLinkIndicator(group, false);
      expect(group.findOne('.linkBadge')).toBeUndefined();
      expect(group.findOne('.linkIcon')).toBeUndefined();
    });

    it('adds badge when hasLink is true and no badge exists', () => {
      const group = CanvasRendererService.createPinNode(makePin(), {});
      expect(group.findOne('.linkBadge')).toBeUndefined();
      CanvasRendererService.updatePinLinkIndicator(group, true);
      expect(group.findOne('.linkBadge')).toBeDefined();
    });

    it('does not add duplicate badge when one already exists', () => {
      const group = CanvasRendererService.createPinNode(
        makePin({ linkedElementId: 'E1' }),
        {}
      );
      CanvasRendererService.updatePinLinkIndicator(group, true);
      expect(group.find('.linkBadge')).toHaveLength(1);
    });
  });

  // ─── createImageNode (static) ────────────────────────────────────────────

  describe('createImageNode (static)', () => {
    it('calls resolveSrc with the image src', () => {
      const resolveSrc = vi.fn(() => Promise.resolve(''));
      CanvasRendererService.createImageNode(makeImage(), {}, resolveSrc);
      expect(resolveSrc).toHaveBeenCalledWith('https://example.com/img.jpg');
    });

    it('calls warnLogger when resolveSrc rejects', async () => {
      const warnLogger = vi.fn();
      const resolveSrc = vi.fn(() => Promise.reject(new Error('fail')));
      CanvasRendererService.createImageNode(
        makeImage(),
        {},
        resolveSrc,
        warnLogger
      );
      // Allow microtask queue to flush
      await Promise.resolve();
      await Promise.resolve();
      expect(warnLogger).toHaveBeenCalled();
    });
  });

  // ─── with stage initialized ──────────────────────────────────────────────

  describe('with stage initialized', () => {
    let container: HTMLDivElement;

    beforeEach(() => {
      container = document.createElement('div');
      Object.defineProperty(container, 'clientWidth', {
        get: () => 800,
        configurable: true,
      });
      Object.defineProperty(container, 'clientHeight', {
        get: () => 600,
        configurable: true,
      });
      document.body.appendChild(container);
      class ResizeObserverMock {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      }
      vi.stubGlobal('ResizeObserver', ResizeObserverMock);
    });

    afterEach(() => {
      service.destroyStage();
      container.remove();
      vi.unstubAllGlobals();
    });

    describe('an image whose file is not here yet', () => {
      const image = makeImage({
        id: 'art',
        layerId: 'L1',
        src: 'media://art.png',
      });

      /** Loads whatever it is given, unless the address says otherwise. */
      class TestImage {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        crossOrigin = '';
        set src(address: string) {
          queueMicrotask(() =>
            address.includes('broken') ? this.onerror?.() : this.onload?.()
          );
        }
      }

      function open(objects: CanvasImage[]): void {
        vi.stubGlobal('Image', TestImage);
        mockProjectState.project.set({ username: 'alice', slug: 'novel' });
        service.initStage(
          container,
          [makeLayer()],
          objects,
          null,
          makeHandlers()
        );
      }

      function imageIn(id: string): Konva.Node | undefined {
        const node = service.konvaNodes.get(id) as Konva.Group;
        return node.findOne('Image');
      }

      it('shows once a retry finds it', async () => {
        mockLocalStorage.getMediaUrl.mockResolvedValue(null);
        open([image]);
        await service.whenImagesSettled();
        expect(imageIn('art')).toBeUndefined();

        mockLocalStorage.getMediaUrl.mockResolvedValue('blob:art');
        service.retryFailedImages();

        await vi.waitFor(() => expect(imageIn('art')).toBeDefined());
      });

      it('counts as missing until it has loaded', async () => {
        let finishLoading: (url: string | null) => void = () => {};
        mockLocalStorage.getMediaUrl.mockReturnValueOnce(
          new Promise(resolve => {
            finishLoading = resolve;
          })
        );
        open([image]);
        expect(service.missingImageIds()).toEqual(['art']);

        finishLoading(null);
        await service.whenImagesSettled();
        await vi.waitFor(() => expect(service.konvaNodes.size).toBe(1));
        expect(service.missingImageIds()).toEqual(['art']);

        mockLocalStorage.getMediaUrl.mockResolvedValue('blob:art');
        service.retryFailedImages();
        await vi.waitFor(() => expect(imageIn('art')).toBeDefined());
        expect(service.missingImageIds()).toEqual([]);
      });

      it('keeps waiting if a retry finds nothing either', async () => {
        mockLocalStorage.getMediaUrl.mockResolvedValue(null);
        open([image]);
        await service.whenImagesSettled();

        service.retryFailedImages();
        await vi.waitFor(() =>
          expect(mockLocalStorage.getMediaUrl).toHaveBeenCalledTimes(2)
        );
        await vi.waitFor(() =>
          expect(mockMediaSync.fetchMissingMedia).toHaveBeenCalledTimes(2)
        );
        await Promise.resolve();
        expect(imageIn('art')).toBeUndefined();

        mockLocalStorage.getMediaUrl.mockResolvedValue('blob:art');
        await vi.waitFor(() => {
          service.retryFailedImages();
          expect(imageIn('art')).toBeDefined();
        });
      });

      it('tries nothing for an image that has loaded', async () => {
        mockLocalStorage.getMediaUrl.mockResolvedValue('blob:art');
        open([image]);
        await vi.waitFor(() => expect(imageIn('art')).toBeDefined());

        mockLocalStorage.getMediaUrl.mockClear();
        service.retryFailedImages();

        expect(mockLocalStorage.getMediaUrl).not.toHaveBeenCalled();
      });

      it('tries nothing for an image taken off the canvas', async () => {
        mockLocalStorage.getMediaUrl.mockResolvedValue(null);
        open([image]);
        await service.whenImagesSettled();
        service.syncKonvaFromConfig([makeLayer()], [], null, makeHandlers());

        mockLocalStorage.getMediaUrl.mockClear();
        service.retryFailedImages();

        expect(mockLocalStorage.getMediaUrl).not.toHaveBeenCalled();
      });

      it('keeps one retry for an object, whose node was rebuilt', async () => {
        mockLocalStorage.getMediaUrl.mockResolvedValue(null);
        open([image]);
        await service.whenImagesSettled();

        // A new source means a new node, whose load fails as well.
        const other = { ...image, src: 'media://other.png' };
        service.syncKonvaFromConfig(
          [makeLayer()],
          [other],
          null,
          makeHandlers()
        );
        await service.whenImagesSettled();
        await vi.waitFor(() =>
          expect(mockMediaSync.fetchMissingMedia).toHaveBeenCalledTimes(2)
        );
        await vi.waitFor(() =>
          expect(mockLocalStorage.getMediaUrl).toHaveBeenCalledTimes(2)
        );

        mockLocalStorage.getMediaUrl.mockClear();
        mockLocalStorage.getMediaUrl.mockResolvedValue('blob:other');
        await vi.waitFor(() => {
          service.retryFailedImages();
          expect(mockLocalStorage.getMediaUrl).toHaveBeenCalled();
        });

        expect(mockLocalStorage.getMediaUrl).toHaveBeenCalledTimes(1);
        expect(mockLocalStorage.getMediaUrl).toHaveBeenCalledWith(
          'alice/novel',
          expect.stringContaining('other')
        );
      });

      it('does not keep a retry for a node removed while it was loading', async () => {
        let finishLoading: (url: string | null) => void = () => {};
        mockLocalStorage.getMediaUrl.mockReturnValueOnce(
          new Promise(resolve => {
            finishLoading = resolve;
          })
        );
        open([image]);
        service.syncKonvaFromConfig([makeLayer()], [], null, makeHandlers());

        finishLoading(null);
        await service.whenImagesSettled();
        await vi.waitFor(() =>
          expect(mockMediaSync.fetchMissingMedia).toHaveBeenCalled()
        );
        await Promise.resolve();

        mockLocalStorage.getMediaUrl.mockClear();
        service.retryFailedImages();

        expect(mockLocalStorage.getMediaUrl).not.toHaveBeenCalled();
      });

      it('shows as the object is now, not as it was when it failed', async () => {
        mockLocalStorage.getMediaUrl.mockResolvedValue(null);
        open([image]);
        await service.whenImagesSettled();

        service.syncKonvaFromConfig(
          [makeLayer()],
          [{ ...image, width: 321, cornerRadius: 9, blendMode: 'multiply' }],
          null,
          makeHandlers()
        );
        mockLocalStorage.getMediaUrl.mockResolvedValue('blob:art');
        service.retryFailedImages();

        await vi.waitFor(() => expect(imageIn('art')).toBeDefined());
        const drawn = imageIn('art') as Konva.Image;
        expect(drawn.width()).toBe(321);
        expect(drawn.cornerRadius()).toBe(9);
        expect(drawn.globalCompositeOperation()).toBe('multiply');
      });

      it('tries nothing for an address that is not project media', async () => {
        const resolve = vi.spyOn(service, 'resolveImageSrc');
        open([
          makeImage({
            id: 'web',
            layerId: 'L1',
            src: 'https://example.com/broken.png',
          }),
        ]);
        await service.whenImagesSettled();
        await vi.waitFor(() => expect(resolve).toHaveBeenCalledTimes(1));

        service.retryFailedImages();

        expect(resolve).toHaveBeenCalledTimes(1);
      });
    });

    it('initStage returns zoomLevel 1 when no savedViewport', () => {
      const result = service.initStage(
        container,
        [makeLayer()],
        [],
        null,
        makeHandlers()
      );
      expect(result.zoomLevel).toBe(1);
    });

    it('initStage creates a Konva.Layer per config layer', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      expect(service.konvaLayers.size).toBe(1);
      expect(service.konvaLayers.get('L1')).toBeInstanceOf(Konva.Layer);
    });

    it('initStage applies savedViewport zoom and position', () => {
      const result = service.initStage(
        container,
        [makeLayer()],
        [],
        { x: 10, y: 20, zoom: 1.5 },
        makeHandlers()
      );
      expect(result.zoomLevel).toBe(1.5);
      expect(service.stage!.x()).toBe(10);
      expect(service.stage!.y()).toBe(20);
    });

    it('initStage builds text objects into konvaNodes', () => {
      service.initStage(
        container,
        [makeLayer()],
        [makeText()],
        null,
        makeHandlers()
      );
      expect(service.konvaNodes.size).toBe(1);
      expect(service.konvaNodes.get('o1')).toBeInstanceOf(Konva.Text);
    });

    it('destroyStage clears stage, maps, transformer and selectionLayer', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.destroyStage();
      expect(service.stage).toBeNull();
      expect(service.konvaLayers.size).toBe(0);
      expect(service.konvaNodes.size).toBe(0);
      expect(service.transformer).toBeNull();
      expect(service.selectionLayer).toBeNull();
    });

    it('getViewportCenter returns stage-center when no pan', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      const center = service.getViewportCenter();
      expect(center.x).toBeCloseTo(400);
      expect(center.y).toBeCloseTo(300);
    });

    it('getCanvasPointerPosition returns null when stage has no pointer', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      expect(service.getCanvasPointerPosition()).toBeNull();
    });

    it('syncKonvaFromConfig updates layer visibility', () => {
      const layer = makeLayer({ visible: true });
      service.initStage(container, [layer], [], null, makeHandlers());
      service.syncKonvaFromConfig(
        [{ ...layer, visible: false }],
        [],
        null,
        makeHandlers()
      );
      expect(service.konvaLayers.get('L1')!.visible()).toBe(false);
    });

    it('syncKonvaFromConfig rebuilds when a new layer is added', () => {
      const layer = makeLayer();
      service.initStage(container, [layer], [], null, makeHandlers());
      const layer2 = makeLayer({ id: 'L2', name: 'Layer 2', order: 1 });
      service.syncKonvaFromConfig([layer, layer2], [], null, makeHandlers());
      expect(service.konvaLayers.size).toBe(2);
    });

    it('syncKonvaFromConfig does position-only update on second identical sync', () => {
      const layer = makeLayer();
      const obj = makeText();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [obj], null, handlers);
      // First sync: populates render signatures
      service.syncKonvaFromConfig([layer], [obj], null, handlers);
      // Second sync: only position changed (not in render signature)
      service.syncKonvaFromConfig(
        [layer],
        [{ ...obj, x: 99, y: 88 }],
        null,
        handlers
      );
      const node = service.konvaNodes.get('o1')!;
      expect(node.x()).toBe(99);
      expect(node.y()).toBe(88);
    });

    describe('when the canvas changes while an object is in hand', () => {
      const layer = makeLayer();
      const text = makeText();

      /** Draw the canvas again, as after somebody else's stroke. */
      const sync = (...objects: (CanvasPath | CanvasText)[]) =>
        service.syncKonvaFromConfig([layer], objects, 'o1', handlers);

      let handlers: CanvasNodeHandlers;
      let node: Konva.Node;

      beforeEach(() => {
        handlers = makeHandlers();
        service.initStage(container, [layer], [text], null, handlers);
        node = service.konvaNodes.get('o1')!;
      });

      it('leaves a dragged object where the pointer has it', () => {
        node.startDrag();
        node.position({ x: 150, y: 160 });

        sync({ ...text, fill: '#ff0000' }, makePath({ id: 'theirs' }));
        expect(node.position()).toEqual({ x: 150, y: 160 });
        expect((node as Konva.Text).fill()).toBe('#ff0000');

        node.stopDrag();
        expect(handlers.onDragEnd).toHaveBeenCalledWith('o1', 150, 160);
      });

      it('leaves every object of a dragged selection where it is', () => {
        const path = makePath({ id: 'o2', x: 30, y: 30 });
        sync(text, path);
        const other = service.konvaNodes.get('o2')!;
        service.transformer!.nodes([node, other]);
        node.startDrag();
        node.position({ x: 110, y: 120 });
        // Konva pulls the rest of the selection along.
        node.fire('dragmove');

        sync(text, path);
        expect(node.position()).toEqual({ x: 110, y: 120 });
        expect(other.position()).toEqual({ x: 130, y: 130 });
        node.stopDrag();
        other.stopDrag();
      });

      it('leaves an object as it is while it is resized or turned', () => {
        const other = makePath({ id: 'o2' });
        sync(text, other);
        service.transformer!.nodes([node]);
        vi.spyOn(service.transformer!, 'isTransforming').mockReturnValue(true);
        node.setAttrs({ x: 5, y: 6, scaleX: 2, scaleY: 3, rotation: 45 });

        sync(text, { ...other, x: 70 });
        expect(node.getAttrs()).toMatchObject({
          x: 5,
          y: 6,
          scaleX: 2,
          scaleY: 3,
          rotation: 45,
        });
        // Objects that are not in the transformer follow the canvas.
        expect(service.konvaNodes.get('o2')!.x()).toBe(70);
      });

      it('leaves the side of a text where the pointer holds it', () => {
        sync({ ...text, width: 200 });
        const words = node as Konva.Text;
        expect(words.width()).toBe(200);
        service.transformer!.nodes([node]);
        const transforming = vi
          .spyOn(service.transformer!, 'isTransforming')
          .mockReturnValue(true);
        words.width(300);

        sync({ ...text, width: 200, fill: '#ff0000' });
        expect(words.width()).toBe(300);
        expect(words.fill()).toBe('#ff0000');

        // A second finger ended the gesture
        service.putBack({ ...text, width: 200 });
        expect(words.width()).toBe(200);

        transforming.mockReturnValue(false);
        sync(text);
        expect(words.getAttrs().width).toBeUndefined();
      });

      it('puts an object back that was locked under the pointer', () => {
        node.startDrag();
        node.position({ x: 150, y: 160 });

        sync({ ...text, locked: true });
        expect(node.isDragging()).toBe(false);
        expect(node.position()).toEqual({ x: text.x, y: text.y });
        expect(handlers.onDragEnd).toHaveBeenCalledWith('o1', text.x, text.y);
      });

      it.each(['dragend', 'transformend'])(
        'keeps nothing of a gesture that a second finger ended (%s)',
        end => {
          node.setAttrs({ x: 150, scaleX: 2, rotation: 45 });
          node.fire(end, { evt: new Event('touchcancel') });

          expect(handlers.onDragEnd).not.toHaveBeenCalled();
          expect(handlers.onTransformEnd).not.toHaveBeenCalled();
          expect(handlers.onGestureCancel).toHaveBeenCalledWith('o1');

          service.putBack(text);
          expect(node.getAttrs()).toMatchObject({
            x: text.x,
            scaleX: text.scaleX,
            rotation: text.rotation,
          });
        }
      );

      it('has nothing to put back when the object is gone', () => {
        expect(() => service.putBack(makePath({ id: 'gone' }))).not.toThrow();
      });
    });

    it('keeps the same node when only style changes', () => {
      const layer = makeLayer();
      const obj = makePath();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [obj], null, handlers);
      const before = service.konvaNodes.get('o1');

      service.syncKonvaFromConfig(
        [layer],
        [{ ...obj, stroke: '#ff0000', strokeWidth: 9 }],
        null,
        handlers
      );

      const after = service.konvaNodes.get('o1') as Konva.Line;
      expect(after).toBe(before);
      expect(after.stroke()).toBe('#ff0000');
      expect(after.strokeWidth()).toBe(9);
    });

    it('works out the ink of a stroke only when the stroke has changed', () => {
      const layer = makeLayer();
      const thin = makePath({ pressures: [0.5, 1, 0.5] });
      const thick = { ...thin, strokeWidth: 9 };
      const handlers = makeHandlers();
      service.initStage(container, [layer], [thin], null, handlers);
      const node = service.konvaNodes.get('o1') as Konva.Line;
      const shown = (obj: CanvasObject) => {
        service.syncKonvaFromConfig([layer], [obj], null, handlers);
        return node.points();
      };
      const thinInk = node.points();

      expect(shown(thin)).toBe(thinInk);
      const thickInk = shown(thick);
      expect(thickInk).not.toEqual(thinInk);
      // As after an undo
      expect(shown(thin)).toEqual(thinInk);
    });

    it('keeps the image node across edits so it does not reload', () => {
      const layer = makeLayer();
      const obj = makeImage();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [obj], null, handlers);
      const before = service.konvaNodes.get('o1');

      service.syncKonvaFromConfig(
        [layer],
        [{ ...obj, width: 400, height: 300 }],
        null,
        handlers
      );

      expect(service.konvaNodes.get('o1')).toBe(before);
    });

    it('rebuilds the node when the image source changes', () => {
      const layer = makeLayer();
      const obj = makeImage();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [obj], null, handlers);
      const before = service.konvaNodes.get('o1');

      service.syncKonvaFromConfig(
        [layer],
        [{ ...obj, src: 'https://example.com/other.png' }],
        null,
        handlers
      );

      expect(service.konvaNodes.get('o1')).not.toBe(before);
    });

    it('rebuilds the node when a shape changes variant', () => {
      const layer = makeLayer();
      const handlers = makeHandlers();
      service.initStage(
        container,
        [layer],
        [makeShape('rect')],
        null,
        handlers
      );
      const before = service.konvaNodes.get('o1');

      service.syncKonvaFromConfig(
        [layer],
        [makeShape('ellipse')],
        null,
        handlers
      );

      const after = service.konvaNodes.get('o1');
      expect(after).not.toBe(before);
      expect(after).toBeInstanceOf(Konva.Ellipse);
    });

    it('drops nodes for objects that were deleted', () => {
      const layer = makeLayer();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [makeText()], null, handlers);

      service.syncKonvaFromConfig([layer], [], null, handlers);
      expect(service.konvaNodes.size).toBe(0);
    });

    it('moves a node when its object changes layer', () => {
      const layer = makeLayer();
      const layer2 = makeLayer({ id: 'L2', name: 'Layer 2', order: 1 });
      const obj = makeText();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [obj], null, handlers);

      service.syncKonvaFromConfig(
        [layer, layer2],
        [{ ...obj, layerId: 'L2' }],
        null,
        handlers
      );

      const node = service.konvaNodes.get('o1');
      expect(node?.getLayer()).toBe(service.konvaLayers.get('L2'));
    });

    it('drops nodes that belonged to a deleted layer', () => {
      const layer = makeLayer();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [makeText()], null, handlers);

      const other = makeLayer({ id: 'L2', name: 'Layer 2', order: 0 });
      service.syncKonvaFromConfig([other], [], null, handlers);

      expect(service.konvaNodes.size).toBe(0);
      expect(service.konvaLayers.has('L1')).toBe(false);
    });

    it('applies object opacity', () => {
      const layer = makeLayer();
      const obj = makeText();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [obj], null, handlers);

      service.syncKonvaFromConfig(
        [layer],
        [{ ...obj, opacity: 0.4 }],
        null,
        handlers
      );

      expect(service.konvaNodes.get('o1')!.opacity()).toBe(0.4);
    });

    it('fades a layer as a whole, not its objects', () => {
      const layer = makeLayer({ opacity: 0.6 });
      const handlers = makeHandlers();
      service.initStage(container, [layer], [makeText()], null, handlers);
      const shown = () =>
        service.konvaLayers.get('L1')!.getNativeCanvasElement().style.opacity;
      expect(shown()).toBe('0.6');

      service.syncKonvaFromConfig(
        [{ ...layer, opacity: 0.25 }],
        [makeText()],
        null,
        handlers
      );

      expect(shown()).toBe('0.25');
      expect(service.konvaNodes.get('o1')!.getAbsoluteOpacity()).toBe(1);
    });

    it('mirrors object array order into z-order', () => {
      const layer = makeLayer();
      const a = makeText({ id: 'a' });
      const b = makeText({ id: 'b' });
      const handlers = makeHandlers();
      service.initStage(container, [layer], [a, b], null, handlers);

      service.syncKonvaFromConfig([layer], [b, a], null, handlers);

      const nodeA = service.konvaNodes.get('a')!;
      const nodeB = service.konvaNodes.get('b')!;
      expect(nodeA.zIndex()).toBeGreaterThan(nodeB.zIndex());
    });

    it('keeps the preview layer above the content layers', () => {
      const layer = makeLayer();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [], null, handlers);
      service.syncKonvaFromConfig([layer], [], null, handlers);

      const preview = service.previewLayer!;
      expect(preview.zIndex()).toBeGreaterThan(
        service.konvaLayers.get('L1')!.zIndex()
      );
      expect(service.selectionLayer!.zIndex()).toBeGreaterThan(
        preview.zIndex()
      );
    });

    it('setContentInteractive stops objects from taking pointer events', () => {
      const layer = makeLayer();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [], null, handlers);

      service.setContentInteractive(false);
      expect(service.konvaLayers.get('L1')!.listening()).toBe(false);

      service.setContentInteractive(true);
      expect(service.konvaLayers.get('L1')!.listening()).toBe(true);
    });

    describe('what the pointer moves', () => {
      const layer = makeLayer();
      const text = makeText({ id: 'text' });
      const objects = [
        text,
        makePin({ id: 'pin' }),
        makePath({ id: 'locked', locked: true }),
        makeImage({ id: 'backdrop', isBackground: true }),
      ];
      const draggable = () =>
        [...service.konvaNodes]
          .filter(([, node]) => node.draggable())
          .map(([id]) => id);

      it('is every object that is neither locked nor a backdrop', () => {
        service.initStage(container, [layer], objects, null, makeHandlers());
        expect(draggable()).toEqual(['text', 'pin']);

        service.syncKonvaFromConfig(
          [layer],
          objects.map(o => ({ ...o, locked: o.id === 'text' })),
          null,
          makeHandlers()
        );
        expect(draggable()).toEqual(['pin', 'locked']);
      });

      it('is nothing with the Pan tool, also after a change by others', () => {
        const handlers = makeHandlers();
        service.initStage(container, [layer], objects, null, handlers);

        service.setContentMovable(false);
        expect(draggable()).toEqual([]);
        // A click still selects, and a double click still opens a link.
        expect(service.konvaLayers.get('L1')!.listening()).toBe(true);
        expect(service.annotationsLayer!.listening()).toBe(true);

        const changed = { ...text, fill: '#ff0000' };
        const added = makePath({ id: 'added' });
        service.syncKonvaFromConfig(
          [layer],
          [changed, ...objects.slice(1), added],
          null,
          handlers
        );
        service.putBack(changed);
        expect(draggable()).toEqual([]);

        service.setContentMovable(true);
        expect(draggable()).toEqual(['text', 'pin', 'added']);
      });

      it('leaves out the handles while a stroke or a pan can start there', () => {
        service.initStage(container, [layer], objects, null, makeHandlers());
        service.syncFrames([makeFrame()], frameOpts());
        service.setFrameEditing('F1', vi.fn());
        const handles = () => [
          service.selectionLayer!.listening(),
          service.framesLayer!.listening(),
        ];
        expect(handles()).toEqual([true, true]);

        service.setContentInteractive(false);
        expect(handles()).toEqual([false, false]);
        service.setContentInteractive(true);
        service.setContentMovable(false);
        expect(handles()).toEqual([false, false]);
        service.setContentMovable(true);
        expect(handles()).toEqual([true, true]);

        service.setFrameEditing(null);
        expect(handles()).toEqual([true, false]);
      });
    });

    it('keeps locked layers unlistening when interactivity returns', () => {
      const layer = makeLayer({ locked: true });
      const handlers = makeHandlers();
      service.initStage(container, [layer], [], null, handlers);

      service.setContentInteractive(false);
      service.setContentInteractive(true);
      expect(service.konvaLayers.get('L1')!.listening()).toBe(false);
    });

    it('survives a sync while content is non-interactive', () => {
      const layer = makeLayer();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [], null, handlers);
      service.setContentInteractive(false);

      service.syncKonvaFromConfig([layer], [makeText()], null, handlers);
      expect(service.konvaLayers.get('L1')!.listening()).toBe(false);
    });

    it('detaches a destroyed node from the transformer', () => {
      const layer = makeLayer();
      const obj = makeText();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [obj], null, handlers);

      const node = service.konvaNodes.get('o1')!;
      service.transformer!.nodes([node]);

      service.syncKonvaFromConfig([layer], [], null, handlers);
      expect(service.transformer!.nodes()).toHaveLength(0);
    });

    it('rebuildAllKonvaNodes clears nodes when no objects provided', () => {
      const layer = makeLayer();
      service.initStage(container, [layer], [makeText()], null, makeHandlers());
      service.rebuildAllKonvaNodes([layer], [], null, makeHandlers());
      expect(service.konvaNodes.size).toBe(0);
    });

    it('rebuildAllKonvaNodes re-selects the selected node', () => {
      const layer = makeLayer();
      const obj = makeText();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [obj], null, handlers);
      service.rebuildAllKonvaNodes([layer], [obj], 'o1', handlers);
      expect(handlers.onSelectKonvaNode).toHaveBeenCalled();
    });

    it('createKonvaNode click fires onSelect', () => {
      const layer = makeLayer();
      const obj = makeText();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [obj], null, handlers);
      const node = service.konvaNodes.get('o1')!;
      node.fire('click');
      expect(handlers.onSelect).toHaveBeenCalledWith('o1');
    });

    it('createKonvaNode dragend fires onDragEnd with position', () => {
      const layer = makeLayer();
      const obj = makeText();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [obj], null, handlers);
      const node = service.konvaNodes.get('o1')!;
      node.fire('dragend');
      expect(handlers.onDragEnd).toHaveBeenCalledWith(
        'o1',
        expect.any(Number),
        expect.any(Number)
      );
    });

    // ─── Annotations overlay, frames, links and gradients ──────────────────

    const makeFrame = (o: Partial<CanvasFrame> = {}): CanvasFrame => ({
      id: 'F1',
      name: 'Canvas',
      kind: 'canvas',
      x: 0,
      y: 0,
      width: 100,
      height: 80,
      visible: true,
      ...o,
    });

    const frameOpts = (o: Partial<{ framesVisible: boolean }> = {}) => ({
      framesVisible: true,
      ...o,
    });

    it('routes pins onto the annotations overlay, not their layer', () => {
      service.initStage(
        container,
        [makeLayer()],
        [makePin()],
        null,
        makeHandlers()
      );
      const node = service.konvaNodes.get('o1')!;
      expect(node.getLayer()).toBe(service.annotationsLayer);
      expect(service.konvaLayers.get('L1')!.getChildren()).toHaveLength(0);
    });

    it('renders pins whose layer no longer exists', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.syncKonvaFromConfig(
        [makeLayer()],
        [makePin({ layerId: 'gone' })],
        null,
        makeHandlers()
      );
      expect(service.konvaNodes.get('o1')?.getLayer()).toBe(
        service.annotationsLayer
      );
    });

    it('keeps the annotations overlay above the artwork layers', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.syncKonvaFromConfig([makeLayer()], [], null, makeHandlers());
      const artwork = service.konvaLayers.get('L1')!.getZIndex();
      expect(service.annotationsLayer!.getZIndex()).toBeGreaterThan(artwork);
      expect(service.framesLayer!.getZIndex()).toBeGreaterThan(
        service.annotationsLayer!.getZIndex()
      );
    });

    it('setContentInteractive toggles the annotations overlay too', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.setContentInteractive(false);
      expect(service.annotationsLayer!.listening()).toBe(false);
      service.setContentInteractive(true);
      expect(service.annotationsLayer!.listening()).toBe(true);
    });

    it('rebuildAllKonvaNodes does not duplicate pins on the overlay', () => {
      const handlers = makeHandlers();
      service.initStage(container, [makeLayer()], [makePin()], null, handlers);
      service.rebuildAllKonvaNodes([makeLayer()], [makePin()], null, handlers);
      expect(service.annotationsLayer!.getChildren()).toHaveLength(1);
    });

    it('syncFrames draws frames and reconciles removals', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.syncFrames(
        [makeFrame(), makeFrame({ id: 'F2', kind: 'crop' })],
        frameOpts()
      );
      expect(service.framesLayer!.getChildren()).toHaveLength(2);

      service.syncFrames([makeFrame()], frameOpts());
      expect(service.framesLayer!.getChildren()).toHaveLength(1);

      service.syncFrames(undefined, frameOpts());
      expect(service.framesLayer!.getChildren()).toHaveLength(0);
    });

    it('syncPage paints the page inside the canvas-size frame only', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      const rect = service.pageLayer!.findOne<Konva.Rect>('.pageRect')!;
      expect(rect.visible()).toBe(false);

      service.syncPage(
        '#1e1e1e',
        makeFrame({ x: 10, y: 20, width: 300, height: 200 })
      );
      expect(rect.visible()).toBe(true);
      expect(rect.fill()).toBe('#1e1e1e');
      expect(rect.position()).toEqual({ x: 10, y: 20 });
      expect(rect.size()).toEqual({ width: 300, height: 200 });

      // Without a canvas size the page is the whole canvas, painted by CSS.
      service.syncPage('#1e1e1e', undefined);
      expect(rect.visible()).toBe(false);
    });

    it('keeps the page layer beneath the artwork after a sync', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.syncKonvaFromConfig([makeLayer()], [], null, makeHandlers());
      expect(service.stage!.getLayers()[0]).toBe(service.pageLayer);
    });

    it('styles the canvas-size frame solid and crop frames dashed', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.syncFrames(
        [makeFrame(), makeFrame({ id: 'F2', kind: 'crop' })],
        frameOpts()
      );
      const [canvasGroup, cropGroup] = service.framesLayer!.getChildren();
      const canvasRect = (canvasGroup as Konva.Group).findOne<Konva.Rect>(
        '.frameRect'
      )!;
      const cropRect = (cropGroup as Konva.Group).findOne<Konva.Rect>(
        '.frameRect'
      )!;
      expect(canvasRect.dash()).toEqual([]);
      expect(canvasRect.strokeScaleEnabled()).toBe(false);
      expect(cropRect.dash()).toEqual([6, 4]);
    });

    it('hides frames per-frame and globally', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      const frames = [makeFrame(), makeFrame({ id: 'F2', kind: 'crop' })];

      service.syncFrames(frames, frameOpts({ framesVisible: false }));
      for (const group of service.framesLayer!.getChildren()) {
        expect(group.visible()).toBe(false);
      }

      service.syncFrames([makeFrame({ visible: false })], frameOpts());
      expect(service.framesLayer!.getChildren()[0].visible()).toBe(false);
    });

    it('counter-scales frame labels against the stage zoom', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.syncFrames([makeFrame()], frameOpts());
      service.stage!.scale({ x: 2, y: 2 });
      service.updateFrameOverlayScale(2);

      const label = (
        service.framesLayer!.getChildren()[0] as Konva.Group
      ).findOne<Konva.Label>('.frameLabel')!;
      expect(label.scaleX()).toBeCloseTo(0.5);
    });

    it('setFrameEditing attaches a transformer and commits geometry', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.syncFrames([makeFrame()], frameOpts());

      const onChange = vi.fn();
      service.setFrameEditing('F1', onChange);
      expect(service.framesLayer!.listening()).toBe(true);

      const group = service.framesLayer!.getChildren()[0] as Konva.Group;
      const rect = group.findOne<Konva.Rect>('.frameRect')!;
      expect(rect.draggable()).toBe(true);

      rect.position({ x: 10, y: 5 });
      rect.scale({ x: 2, y: 1 });
      rect.fire('transformend');

      expect(onChange).toHaveBeenCalledWith('F1', {
        x: 10,
        y: 5,
        width: 200,
        height: 80,
      });
      // Scale is normalized back into width/height.
      expect(rect.scaleX()).toBe(1);
    });

    it('puts a frame back when a second finger ends the drag', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.syncFrames([makeFrame()], frameOpts());
      const onChange = vi.fn();
      service.setFrameEditing('F1', onChange);
      const rect = service.framesLayer!.findOne<Konva.Rect>('.frameRect')!;

      rect.position({ x: 10, y: 5 });
      rect.fire('dragend', { evt: new Event('touchcancel') });

      expect(onChange).not.toHaveBeenCalled();
      expect(rect.position()).toEqual({ x: 0, y: 0 });
    });

    it('editing frames are grabbed by their border only', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.syncFrames([makeFrame()], frameOpts());
      service.setFrameEditing('F1', vi.fn());

      const rect = (
        service.framesLayer!.getChildren()[0] as Konva.Group
      ).findOne<Konva.Rect>('.frameRect')!;
      // A filled hit area would sit above every object inside the frame.
      expect(rect.fillEnabled()).toBe(false);
      expect(rect.hitStrokeWidth()).toBeGreaterThan(0);
    });

    it('a creation tool switches the editing frame off the hit graph', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.syncFrames([makeFrame()], frameOpts());
      service.setFrameEditing('F1', vi.fn());
      expect(service.framesLayer!.listening()).toBe(true);

      service.setContentInteractive(false);
      expect(service.framesLayer!.listening()).toBe(false);
      service.setContentInteractive(true);
      expect(service.framesLayer!.listening()).toBe(true);
    });

    it('re-selecting the same frame keeps the existing transformer', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.syncFrames([makeFrame()], frameOpts());
      service.setFrameEditing('F1', vi.fn());
      const before = service.framesLayer!.findOne('Transformer');
      service.setFrameEditing('F1', vi.fn());
      expect(service.framesLayer!.findOne('Transformer')).toBe(before);
    });

    it('setFrameEditing(null) tears the editing state down', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.syncFrames([makeFrame()], frameOpts());
      service.setFrameEditing('F1', vi.fn());
      service.setFrameEditing(null);

      const rect = (
        service.framesLayer!.getChildren()[0] as Konva.Group
      ).findOne<Konva.Rect>('.frameRect')!;
      expect(rect.draggable()).toBe(false);
      expect(service.framesLayer!.listening()).toBe(false);
    });

    it('setFrameEditing ignores unknown frames', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());
      service.syncFrames([makeFrame()], frameOpts());
      expect(() => service.setFrameEditing('nope', vi.fn())).not.toThrow();
      expect(service.framesLayer!.listening()).toBe(false);
    });

    it('follows a role change on objects that are already drawn', () => {
      const handlers = makeHandlers();
      const text = { ...makeText(), id: 't1' };
      const sync = () =>
        service.syncKonvaFromConfig([makeLayer()], [text], 't1', handlers);
      mockProjectState.canWrite.set(false);
      service.initStage(container, [makeLayer()], [text], null, handlers);
      const node = service.konvaNodes.get('t1')!;
      expect(node.draggable()).toBe(false);
      node.fire('dblclick');
      expect(handlers.onDblClickText).not.toHaveBeenCalled();

      mockProjectState.canWrite.set(true);
      sync();
      expect(node.draggable()).toBe(true);
      node.fire('dblclick');
      expect(handlers.onDblClickText).toHaveBeenCalledTimes(1);

      service.transformer!.nodes([node]);
      mockProjectState.canWrite.set(false);
      sync();
      expect(node.draggable()).toBe(false);
      expect(service.transformer!.nodes()).toEqual([]);
      node.fire('dblclick');
      expect(handlers.onDblClickText).toHaveBeenCalledTimes(1);
    });

    it('drops the handles of a multi-selection only when the user may no longer edit', () => {
      const handlers = makeHandlers();
      const objects = [
        { ...makeText(), id: 't1' },
        { ...makeText(), id: 't2' },
      ];
      service.initStage(container, [makeLayer()], objects, null, handlers);
      const nodes = objects.map(object => service.konvaNodes.get(object.id)!);
      service.transformer!.nodes(nodes);

      service.syncKonvaFromConfig([makeLayer()], objects, null, handlers);
      expect(service.transformer!.nodes()).toEqual(nodes);

      mockProjectState.canWrite.set(false);
      service.syncKonvaFromConfig([makeLayer()], objects, null, handlers);
      expect(service.transformer!.nodes()).toEqual([]);
    });

    describe('handles', () => {
      const CORNERS = ['bottom-left', 'bottom-right', 'top-left', 'top-right'];
      const SIDES = ['bottom-center', 'middle-left', 'middle-right'];
      const ALL = [...CORNERS, ...SIDES, 'rotater', 'top-center'].sort();
      const TURNABLE = [...CORNERS, 'rotater'].sort();

      const rect = (id: string, overrides: Partial<CanvasShape> = {}) => ({
        ...makeShape('rect'),
        id,
        ...overrides,
      });

      /** Draw the canvas and select objects on it. */
      function select(
        objects: CanvasShape[],
        { layers = [makeLayer()], ids = objects.map(o => o.id) } = {}
      ): Konva.Node[] {
        const handlers = makeHandlers();
        service.initStage(container, layers, objects, null, handlers);
        const nodes = ids.map(id => service.konvaNodes.get(id)!);
        service.attachHandles(nodes);
        return nodes;
      }

      const shown = () =>
        service
          .transformer!.find('._anchor')
          .filter(handle => handle.visible())
          .map(handle => handle.name().split(' ')[0])
          .sort();

      it('are all there for one object, also for a turned one', () => {
        expect(select([rect('a')])).toEqual(service.transformer!.nodes());
        expect(shown()).toEqual(ALL);
        service.destroyStage();

        select([rect('a', { rotation: 30 })]);
        expect(shown()).toEqual(ALL);
      });

      it.each([
        ['locked itself', { locked: true }, {}],
        ['on a locked layer', {}, { locked: true }],
        ['on a hidden layer', {}, { visible: false }],
      ])('are missing around an object %s', (_, object, layer) => {
        const nodes = select([rect('a', object)], {
          layers: [makeLayer(layer)],
        });
        expect(service.transformer!.nodes()).toEqual(nodes);
        expect(shown()).toEqual([]);
      });

      it('go when the layer is locked, and come back', () => {
        const [node] = select([rect('a')]);
        const sync = (locked: boolean) =>
          service.syncKonvaFromConfig(
            [makeLayer({ locked })],
            [rect('a')],
            'a',
            makeHandlers()
          );

        sync(true);
        expect(shown()).toEqual([]);
        expect(service.transformer!.nodes()).toEqual([node]);

        sync(false);
        expect(shown()).toEqual(ALL);
      });

      it('move no locked object along with the rest', () => {
        const [free, locked, onLockedLayer] = select(
          [
            rect('free'),
            rect('locked', { locked: true }),
            rect('beneath', { layerId: 'L2' }),
          ],
          { layers: [makeLayer(), makeLayer({ id: 'L2', locked: true })] }
        );
        expect(service.transformer!.nodes()).toEqual([free]);

        free.startDrag();
        free.position({ x: 110, y: 120 });
        // Konva pulls the rest of the selection along.
        free.fire('dragmove');
        free.stopDrag();
        for (const node of [locked, onLockedLayer]) {
          expect(node.position()).toEqual({ x: 10, y: 20 });
        }
      });

      it('stay as they are while the same objects are selected', () => {
        const nodes = select([rect('a'), rect('b')]);
        const attach = vi.spyOn(service.transformer!, 'nodes');
        const layOut = vi.spyOn(service.transformer!, 'update');
        service.attachHandles([...nodes].reverse());

        expect(attach.mock.calls.filter(([list]) => list)).toEqual([]);
        expect(layOut).not.toHaveBeenCalled();
      });

      it.each([
        ['upright', 0, ALL],
        ['on its side', 90, ALL],
        ['on its side, but for a rounding', 90.0000001, ALL],
        ['on its head', -180, ALL],
        ['turned', 30, TURNABLE],
        ['turned a little', 1, TURNABLE],
      ])('of a group with one that is %s', (_, rotation, handles) => {
        select([rect('a'), rect('b', { rotation })]);
        expect(shown()).toEqual(handles);
      });

      it('change nothing that a canvas could not store', () => {
        const nodes = select([
          rect('a'),
          rect('b', { x: 300, y: 200, rotation: 30 }),
        ]);
        pullHandle(service.transformer!, 'bottom-right', 200, 90);

        for (const node of nodes) {
          expect(node.scaleX()).toBeGreaterThan(1.2);
          expect(node.scaleY()).toBeCloseTo(node.scaleX());
          expect(node.skewX()).toBeCloseTo(0);
          expect(node.skewY()).toBeCloseTo(0);
        }
        expect(nodes[1].rotation()).toBeCloseTo(30);
      });
    });

    it('opens the linked element on double-click for pins and shapes', () => {
      const handlers = makeHandlers();
      handlers.onOpenLinkedObject = vi.fn();
      const pin = makePin({ id: 'p1', linkedElementId: 'el-1' });
      const shape: CanvasShape = {
        ...makeShape('rect'),
        id: 's1',
        linkedElementId: 'el-1',
      };
      service.initStage(container, [makeLayer()], [pin, shape], null, handlers);

      service.konvaNodes.get('p1')!.fire('dblclick');
      service.konvaNodes.get('s1')!.fire('dblclick');
      expect(handlers.onOpenLinkedObject).toHaveBeenCalledTimes(2);
    });

    it('follows the name of a pin, and centres each new one', () => {
      // The stand-in for a canvas has no letters to measure
      vi.spyOn(Konva.Text.prototype, 'getTextWidth').mockImplementation(
        function (this: Konva.Text) {
          return this.text().length * 6;
        }
      );
      const handlers = makeHandlers();
      const show = (label: string) => {
        service.syncKonvaFromConfig(
          [makeLayer()],
          [makePin({ id: 'p1', label })],
          null,
          handlers
        );
        const group = service.konvaNodes.get('p1') as Konva.Group;
        return group.find<Konva.Text>('.pinLabel');
      };
      service.initStage(container, [makeLayer()], [], null, handlers);
      const [first] = show('Town');
      expect(first.offsetX()).toBe(12);
      const node = service.konvaNodes.get('p1');

      const [renamed, ...more] = show('The Old Harbour');
      expect(more).toEqual([]);
      expect(renamed.text()).toBe('The Old Harbour');
      expect(renamed.offsetX()).toBe(45);
      expect(renamed).toBe(first);
      expect(service.konvaNodes.get('p1')).toBe(node);

      expect(show('')).toEqual([]);
      expect(show('Back')[0].text()).toBe('Back');
    });

    it('leaves the selection and the page alone for the right button', () => {
      const handlers = makeHandlers();
      handlers.onOpenLinkedObject = vi.fn();
      const pin = makePin({ id: 'p1', linkedElementId: 'el-1' });
      const text = { ...makeText(), id: 't1' };
      service.initStage(container, [makeLayer()], [pin, text], null, handlers);
      const clickTwice = (button: number) => {
        const evt = new MouseEvent('mouseup', { button });
        for (const node of service.konvaNodes.values()) {
          node.fire('click', { evt });
          node.fire('dblclick', { evt });
        }
      };

      clickTwice(2);
      expect(handlers.onSelect).not.toHaveBeenCalled();
      expect(handlers.onOpenLinkedObject).not.toHaveBeenCalled();
      expect(handlers.onDblClickText).not.toHaveBeenCalled();

      clickTwice(0);
      expect(handlers.onSelect).toHaveBeenCalledTimes(2);
      expect(handlers.onOpenLinkedObject).toHaveBeenCalledOnce();
      expect(handlers.onDblClickText).toHaveBeenCalledOnce();
    });

    it('does not wire link interactions on unlinked objects', () => {
      const handlers = makeHandlers();
      handlers.onOpenLinkedObject = vi.fn();
      service.initStage(
        container,
        [makeLayer()],
        [makePin({ id: 'p1' })],
        null,
        handlers
      );
      service.konvaNodes.get('p1')!.fire('dblclick');
      expect(handlers.onOpenLinkedObject).not.toHaveBeenCalled();
    });

    it('shows and clears a hover label for a linked object', () => {
      const handlers = makeHandlers();
      handlers.getElementName = vi.fn(() => 'Kingdom of Veyra');
      const pin = makePin({ id: 'p1', linkedElementId: 'el-1' });
      service.initStage(container, [makeLayer()], [pin], null, handlers);

      // Hover labels are positioned from the pointer; give the stage one.
      service.stage!.setPointersPositions({
        clientX: 10,
        clientY: 10,
      });

      service.konvaNodes.get('p1')!.fire('mouseenter');
      const label =
        service.previewLayer!.findOne<Konva.Label>('.linkHoverLabel');
      expect(label).toBeDefined();
      expect(label!.getText().text()).toBe('Kingdom of Veyra');

      service.konvaNodes.get('p1')!.fire('mouseleave');
      expect(service.previewLayer!.findOne('.linkHoverLabel')).toBeUndefined();
    });

    describe('the name of what the pointer is on', () => {
      const layers = [makeLayer(), makeLayer({ id: 'L2', order: 1 })];
      const linkedElementId = 'el-1';
      const region = { ...makeShape('rect'), id: 'r1', layerId: 'L2' };
      const pin = makePin({ id: 'p1', linkedElementId: 'el-2' });
      const objects = [{ ...region, linkedElementId }, pin];
      let handlers: CanvasNodeHandlers;

      /** The name that is shown, and the pointer's shape. */
      const shown = () => [
        service
          .previewLayer!.find<Konva.Label>('.linkHoverLabel')
          .map(label => label.getText().text())
          .join(),
        container.style.cursor,
      ];
      const sync = (to: CanvasLayer[], what: CanvasObject[]) =>
        service.syncKonvaFromConfig(to, what, null, handlers);

      afterEach(() => {
        vi.useRealTimers();
      });

      beforeEach(() => {
        handlers = {
          ...makeHandlers(),
          getElementName: id => (id === 'el-1' ? 'Veyra' : 'Harbour'),
        };
        service.initStage(container, layers, objects, null, handlers);
        service.stage!.setPointersPositions({ clientX: 10, clientY: 10 });
      });

      it('stays while the object is there', () => {
        service.konvaNodes.get('r1')!.fire('mouseenter');
        sync(layers, [{ ...objects[0], x: 90 }]);
        expect(shown()).toEqual(['Veyra', 'pointer']);
      });

      it.each([
        ['the object', layers, [pin]],
        ['its layer', layers.slice(0, 1), objects],
        ['its link', layers, [region, pin]],
      ])('goes with %s', (_, nextLayers, nextObjects) => {
        service.konvaNodes.get('r1')!.fire('mouseenter');
        expect(shown()).toEqual(['Veyra', 'pointer']);

        sync(nextLayers, nextObjects);
        expect(shown()).toEqual(['', '']);
      });

      it('stays for a moment after a tap, also when the one before is over', () => {
        vi.useFakeTimers();
        service.konvaNodes.get('r1')!.fire('tap');
        vi.advanceTimersByTime(1000);
        service.konvaNodes.get('p1')!.fire('tap');
        vi.advanceTimersByTime(1000);
        expect(shown()[0]).toBe('Harbour');

        vi.advanceTimersByTime(500);
        expect(shown()[0]).toBe('');
      });
    });

    it('applies solid, linear and radial shape fills', () => {
      service.initStage(container, [makeLayer()], [], null, makeHandlers());

      const solid: CanvasShape = { ...makeShape('rect'), fill: '#ff0000' };
      const node = CanvasRendererService.createShapeNode(solid, {});
      expect(node.fill()).toBe('#ff0000');

      const linear: CanvasShape = {
        ...makeShape('rect'),
        fill: 'linear-gradient(90deg, #ff0000 0%, #0000ff 100%)',
      };
      CanvasRendererService.applyShapeFill(node, linear);
      expect(node.fillPriority()).toBe('linear-gradient');
      expect(node.fillLinearGradientColorStops()).toEqual([
        0,
        '#ff0000',
        1,
        '#0000ff',
      ]);

      const radial: CanvasShape = {
        ...makeShape('ellipse'),
        fill: 'radial-gradient(#fff 0%, #000 100%)',
      };
      CanvasRendererService.applyShapeFill(node, radial);
      expect(node.fillPriority()).toBe('radial-gradient');
      expect(node.fillRadialGradientColorStops()).toHaveLength(4);

      // Falling back to a plain colour clears the gradient stops.
      CanvasRendererService.applyShapeFill(node, solid);
      expect(node.fillPriority()).toBe('color');
      expect(node.fillLinearGradientColorStops()).toBeUndefined();
    });

    it('hands Konva only colours that a canvas can read', () => {
      // One that it can't would stop the whole layer from being drawn.
      const flag: CanvasShape = {
        ...makeShape('rect'),
        fill: 'linear-gradient(90deg, #002395 0% 50%, 60%, #ffff00000 70%, rgb(255 0 0 / 50%))',
      };
      const node = CanvasRendererService.createShapeNode(flag, {});
      expect(node.fillPriority()).toBe('linear-gradient');
      expect(node.fillLinearGradientColorStops()).toEqual([
        0,
        '#002395',
        0.5,
        '#002395',
        1,
        'rgba(255, 0, 0, 0.5)',
      ]);
    });

    it('background images are non-listening and sort below their siblings', () => {
      const background = makeImage({ id: 'bg', isBackground: true });
      const text = makeText({ id: 'fg' });
      // Background last in the array — z-order must still put it first.
      service.initStage(
        container,
        [makeLayer()],
        [text, background],
        null,
        makeHandlers()
      );
      service.syncKonvaFromConfig(
        [makeLayer()],
        [text, background],
        null,
        makeHandlers()
      );

      const children = service.konvaLayers.get('L1')!.getChildren();
      expect(children[0]).toBe(service.konvaNodes.get('bg'));
      expect(service.konvaNodes.get('bg')!.listening()).toBe(false);
      expect(service.konvaNodes.get('bg')!.draggable()).toBe(false);
    });

    it('a background image is behind its siblings before anything is synced', () => {
      // Opening a canvas and drawing its cover build the stage and stop there.
      service.initStage(
        container,
        [makeLayer()],
        [makeText({ id: 'fg' }), makeImage({ id: 'bg', isBackground: true })],
        null,
        makeHandlers()
      );

      const children = service.konvaLayers.get('L1')!.getChildren();
      expect(children.map(node => node.id())).toEqual(['bg', 'fg']);
    });

    it('createKonvaNode transformend fires onTransformEnd', () => {
      const layer = makeLayer();
      const obj = makeText();
      const handlers = makeHandlers();
      service.initStage(container, [layer], [obj], null, handlers);
      const node = service.konvaNodes.get('o1')!;
      node.fire('transformend');
      expect(handlers.onTransformEnd).toHaveBeenCalledWith('o1', {
        x: 10,
        y: 20,
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
      });
    });

    it('tells the new width of a text whose side was moved', () => {
      const handlers = makeHandlers();
      const texts = [makeText(), makeText({ id: 'o2' })];
      service.initStage(container, [makeLayer()], texts, null, handlers);
      const [node, other] = ['o1', 'o2'].map(
        id => service.konvaNodes.get(id) as Konva.Text
      );
      node.width(320);
      const transformer = service.transformer!;
      vi.spyOn(transformer, 'getActiveAnchor').mockReturnValue('middle-left');

      transformer.nodes([node]);
      node.fire('transformend');
      expect(handlers.onTransformEnd).toHaveBeenLastCalledWith(
        'o1',
        expect.objectContaining({ width: 320 })
      );

      // The sides of several objects scale them all, texts too
      transformer.nodes([node, other]);
      node.fire('transformend');
      expect(handlers.onTransformEnd).toHaveBeenLastCalledWith(
        'o1',
        expect.not.objectContaining({ width: 320 })
      );
    });
  });
});
