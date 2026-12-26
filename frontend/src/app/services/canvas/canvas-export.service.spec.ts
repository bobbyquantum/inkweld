import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { CanvasFrame } from '@models/canvas.model';
import { ProjectStateService } from '@services/project/project-state.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { installCanvas2dStub } from '../../../testing/canvas-2d-stub';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { CanvasService } from './canvas.service';
import { CanvasExportService } from './canvas-export.service';
import { CanvasRendererService } from './canvas-renderer.service';

interface MockStage {
  toDataURL: ReturnType<typeof vi.fn>;
  batchDraw: ReturnType<typeof vi.fn>;
  width: ReturnType<typeof vi.fn>;
  height: ReturnType<typeof vi.fn>;
  x: ReturnType<typeof vi.fn>;
  y: ReturnType<typeof vi.fn>;
  scaleX: ReturnType<typeof vi.fn>;
  scaleY: ReturnType<typeof vi.fn>;
  size: ReturnType<typeof vi.fn>;
  scale: ReturnType<typeof vi.fn>;
  position: ReturnType<typeof vi.fn>;
  add: ReturnType<typeof vi.fn>;
}

function makeStage(): MockStage {
  return {
    add: vi.fn(),
    toDataURL: vi.fn(() => 'data:image/png;base64,abc'),
    batchDraw: vi.fn(),
    width: vi.fn(() => 800),
    height: vi.fn(() => 600),
    x: vi.fn(() => 10),
    y: vi.fn(() => 20),
    scaleX: vi.fn(() => 1.5),
    scaleY: vi.fn(() => 1.5),
    size: vi.fn(),
    scale: vi.fn(),
    position: vi.fn(),
  };
}

const frame: CanvasFrame = {
  id: 'f1',
  name: 'Cover',
  kind: 'canvas',
  x: 100,
  y: 200,
  width: 400,
  height: 640,
  visible: true,
};

describe('CanvasExportService', () => {
  let service: CanvasExportService;
  const project = signal({ username: 'alice', slug: 'book' });
  let renderer: {
    stage: MockStage | null;
    selectionLayer: null;
    previewLayer: null;
    framesLayer: null;
    konvaLayers: Map<string, MockLayer>;
    annotationsLayer: MockLayer | null;
    resolveImageSrc?: ReturnType<typeof vi.fn>;
  };

  interface MockLayer {
    visible: () => boolean;
    getClientRect: () => {
      x: number;
      y: number;
      width: number;
      height: number;
    };
  }
  const makeLayer = (
    rect: { x: number; y: number; width: number; height: number },
    visible = true
  ): MockLayer => ({ visible: () => visible, getClientRect: () => rect });
  let canvasService: { activeConfig: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    // renderStageRegion builds a real Konva layer for the page background.
    installCanvas2dStub();
    renderer = {
      stage: makeStage(),
      selectionLayer: null,
      previewLayer: null,
      framesLayer: null,
      konvaLayers: new Map(),
      annotationsLayer: null,
    };
    canvasService = { activeConfig: vi.fn(() => null) };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        CanvasExportService,
        { provide: CanvasRendererService, useValue: renderer },
        { provide: CanvasService, useValue: canvasService },
        { provide: ProjectStateService, useValue: { project } },
      ],
    });
    service = TestBed.inject(CanvasExportService);
  });

  it('exports the viewport with default pixelRatio 2 when the canvas is empty', () => {
    const clickSpy = vi.fn();
    vi.spyOn(document, 'createElement').mockReturnValueOnce({
      click: clickSpy,
    } as unknown as HTMLAnchorElement);

    service.exportAsPng('mycanvas');

    const stage = renderer.stage!;
    expect(stage.toDataURL).toHaveBeenCalledWith(
      expect.objectContaining({ pixelRatio: 2 })
    );
    // The viewport (800×600 at zoom 1.5, panned by 10,20) in world units.
    expect(stage.size).toHaveBeenCalledWith({
      width: expect.closeTo(533.33, 1),
      height: 400,
    });
    expect(stage.position).toHaveBeenCalledWith({
      x: expect.closeTo(6.67, 1),
      y: expect.closeTo(13.33, 1),
    });
    expect(clickSpy).toHaveBeenCalled();
  });

  it('paints the page colour beneath exports', () => {
    canvasService.activeConfig.mockReturnValue({
      elementId: 'e1',
      layers: [],
      objects: [],
      background: '#1e1e1e',
      inkColor: '#f2f2f2',
    });
    // Konva creates its own <canvas> for the background layer, so stub the
    // download step rather than document.createElement.
    const download = vi
      .spyOn(
        CanvasExportService as unknown as { download: () => void },
        'download'
      )
      .mockImplementation(() => {});

    try {
      service.exportFrameAsPng(frame);
      // renderStageRegion adds a background layer only when given a colour.
      expect(renderer.stage!.add).toHaveBeenCalledTimes(1);
    } finally {
      download.mockRestore();
    }
  });

  it('exports high-res PNG with pixelRatio 3', () => {
    const clickSpy = vi.fn();
    vi.spyOn(document, 'createElement').mockReturnValueOnce({
      click: clickSpy,
    } as unknown as HTMLAnchorElement);

    service.exportAsHighResPng('mycanvas');

    expect(renderer.stage!.toDataURL).toHaveBeenCalledWith(
      expect.objectContaining({ pixelRatio: 3 })
    );
  });

  it('exports the whole area fitted around visible content', () => {
    canvasService.activeConfig.mockReturnValue({
      elementId: 'e1',
      layers: [
        {
          id: 'L1',
          name: 'Layer 1',
          visible: true,
          locked: false,
          opacity: 1,
          order: 0,
        },
      ],
      objects: [
        {
          id: 's1',
          layerId: 'L1',
          type: 'shape',
          shapeType: 'rect',
          x: 100,
          y: 200,
          width: 300,
          height: 100,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          visible: true,
          locked: false,
          stroke: '#000',
          strokeWidth: 1,
        },
      ],
    });
    renderer.konvaLayers.set(
      'L1',
      makeLayer({ x: 100, y: 200, width: 300, height: 100 })
    );
    const clickSpy = vi.fn();
    vi.spyOn(document, 'createElement').mockReturnValueOnce({
      click: clickSpy,
    } as unknown as HTMLAnchorElement);

    service.exportAsPng('mycanvas');

    const stage = renderer.stage!;
    // Rendered bounds plus the 20px padding on every side…
    expect(stage.size).toHaveBeenCalledWith({ width: 340, height: 140 });
    expect(stage.position).toHaveBeenCalledWith({ x: -80, y: -180 });
    // …and the stage restored afterwards.
    expect(stage.size).toHaveBeenLastCalledWith({ width: 800, height: 600 });
    expect(stage.scale).toHaveBeenLastCalledWith({ x: 1.5, y: 1.5 });
    expect(stage.position).toHaveBeenLastCalledWith({ x: 10, y: 20 });
    expect(clickSpy).toHaveBeenCalled();
  });

  it('falls back to the viewport when no object would render', () => {
    canvasService.activeConfig.mockReturnValue({
      elementId: 'e1',
      layers: [
        {
          id: 'L1',
          name: 'Layer 1',
          visible: false,
          locked: false,
          opacity: 1,
          order: 0,
        },
      ],
      objects: [
        {
          id: 's1',
          layerId: 'L1',
          type: 'shape',
          shapeType: 'rect',
          x: 100,
          y: 200,
          width: 300,
          height: 100,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          visible: true,
          locked: false,
          stroke: '#000',
          strokeWidth: 1,
        },
        {
          id: 'p1',
          layerId: 'L1',
          type: 'pin',
          x: 10,
          y: 10,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          visible: false,
          locked: false,
          label: 'Hidden pin',
          color: '#f00',
        },
      ],
    });
    renderer.konvaLayers.set(
      'L1',
      makeLayer({ x: 0, y: 0, width: 0, height: 0 }, false)
    );
    const clickSpy = vi.fn();
    vi.spyOn(document, 'createElement').mockReturnValueOnce({
      click: clickSpy,
    } as unknown as HTMLAnchorElement);

    service.exportAsPng('mycanvas');

    // The hidden-layer shape and hidden pin must not produce a blank
    // default region — the export uses the current viewport instead.
    expect(renderer.stage!.size).toHaveBeenCalledWith({
      width: expect.closeTo(533.33, 1),
      height: 400,
    });
    expect(renderer.stage!.toDataURL).toHaveBeenCalledWith(
      expect.objectContaining({ pixelRatio: 2 })
    );
    expect(clickSpy).toHaveBeenCalled();
  });

  it('still exports the whole area when only a visible pin remains', () => {
    canvasService.activeConfig.mockReturnValue({
      elementId: 'e1',
      layers: [
        {
          id: 'L1',
          name: 'Layer 1',
          visible: false,
          locked: false,
          opacity: 1,
          order: 0,
        },
      ],
      objects: [
        {
          id: 'p1',
          layerId: 'L1',
          type: 'pin',
          x: 10,
          y: 10,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          visible: true,
          locked: false,
          label: 'Pin',
          color: '#f00',
        },
      ],
    });
    renderer.konvaLayers.set(
      'L1',
      makeLayer({ x: 0, y: 0, width: 0, height: 0 }, false)
    );
    renderer.annotationsLayer = makeLayer({
      x: 10,
      y: 10,
      width: 24,
      height: 30,
    });
    const clickSpy = vi.fn();
    vi.spyOn(document, 'createElement').mockReturnValueOnce({
      click: clickSpy,
    } as unknown as HTMLAnchorElement);

    service.exportAsPng('mycanvas');

    // Pins render above every layer, so the fitted-region path is used.
    expect(renderer.stage!.size).toHaveBeenCalled();
    expect(clickSpy).toHaveBeenCalled();
  });

  it('exports exactly the canvas size when one is set', () => {
    canvasService.activeConfig.mockReturnValue({
      elementId: 'e1',
      layers: [],
      objects: [{ id: 'far', layerId: 'L1', type: 'shape', x: 5000, y: 0 }],
      frames: [frame],
    });
    renderer.konvaLayers.set(
      'L1',
      makeLayer({ x: 5000, y: 0, width: 10, height: 10 })
    );
    vi.spyOn(document, 'createElement').mockReturnValueOnce({
      click: vi.fn(),
    } as unknown as HTMLAnchorElement);

    service.exportAsPng('mycanvas');

    expect(renderer.stage!.size).toHaveBeenCalledWith({
      width: 400,
      height: 640,
    });
    expect(renderer.stage!.position).toHaveBeenCalledWith({
      x: -100,
      y: -200,
    });
  });

  it('puts the images themselves into an SVG export', async () => {
    const image = {
      layerId: 'L1',
      type: 'image',
      x: 110,
      y: 210,
      width: 10,
      height: 10,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
    };
    canvasService.activeConfig.mockReturnValue({
      elementId: 'e1',
      layers: [{ id: 'L1', name: 'L1', visible: true, opacity: 1, order: 0 }],
      objects: [
        { ...image, id: 'i1', src: 'media:map' },
        { ...image, id: 'i2', src: 'media:gone' },
        { ...image, id: 'i3', src: 'media:page' },
        { ...image, id: 'i4', src: 'media:cropped', x: 5000 },
      ],
      frames: [frame],
    });
    renderer.resolveImageSrc = vi.fn((src: string) =>
      Promise.resolve(src === 'media:gone' ? '' : src.replace('media', 'blob'))
    );
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        // A stalled server must not hold the export up for good.
        expect(init.signal).toBeInstanceOf(AbortSignal);
        // A server can answer a missing file with a web page.
        const type = url === 'blob:page' ? 'text/html' : 'image/png';
        return Promise.resolve({
          ok: true,
          blob: () => Promise.resolve(new Blob(['x'], { type })),
        });
      })
    );
    let file: Blob | undefined;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
      file = blob as Blob;
      return 'blob:x';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue();

    try {
      await service.exportAsSvg('mycanvas');
    } finally {
      vi.unstubAllGlobals();
    }

    expect(renderer.resolveImageSrc).not.toHaveBeenCalledWith(
      'media:cropped',
      expect.anything()
    );
    // Every image comes from the project that was open when the export began.
    expect(renderer.resolveImageSrc).toHaveBeenCalledWith(
      'media:map',
      expect.objectContaining({ slug: 'book' })
    );
    const svg = await file!.text();
    expect(svg).toContain('viewBox="100 200 400 640"');
    expect(svg.match(/href="data:[^"]*base64,/g)).toHaveLength(1);
    expect(svg.match(/fill="#ccc"/g)).toHaveLength(2);
    expect(svg).not.toContain('media:');
  });

  it('exports a frame region exactly', () => {
    const clickSpy = vi.fn();
    vi.spyOn(document, 'createElement').mockReturnValueOnce({
      click: clickSpy,
    } as unknown as HTMLAnchorElement);

    service.exportFrameAsPng(frame);

    const stage = renderer.stage!;
    expect(stage.size).toHaveBeenCalledWith({ width: 400, height: 640 });
    expect(stage.scale).toHaveBeenCalledWith({ x: 1, y: 1 });
    expect(stage.position).toHaveBeenCalledWith({ x: -100, y: -200 });
    expect(stage.size).toHaveBeenLastCalledWith({ width: 800, height: 600 });
    expect(clickSpy).toHaveBeenCalled();
  });

  it('restores the stage even when export throws', () => {
    canvasService.activeConfig.mockReturnValue({
      elementId: 'e1',
      layers: [],
      objects: [],
      frames: [frame],
    });
    const stage = renderer.stage!;
    stage.toDataURL.mockImplementation(() => {
      throw new Error('boom');
    });

    expect(service.exportFrameAsPng(frame)).toBe(false);
    expect(stage.size).toHaveBeenLastCalledWith({ width: 800, height: 600 });
    expect(stage.position).toHaveBeenLastCalledWith({ x: 10, y: 20 });
  });

  it('reports failure when the browser refuses to render the canvas', () => {
    canvasService.activeConfig.mockReturnValue({
      elementId: 'e1',
      layers: [],
      objects: [],
      frames: [frame],
    });
    renderer.stage!.toDataURL.mockReturnValue('data:,');
    const clickSpy = vi.fn();
    vi.spyOn(document, 'createElement').mockReturnValue({
      click: clickSpy,
    } as unknown as HTMLAnchorElement);

    expect(service.exportFrameAsPng(frame)).toBe(false);
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it('scales the pixel ratio down so huge regions stay renderable', () => {
    const huge = { x: 0, y: 0, width: 8000, height: 6000 };
    // 8000 × 3 = 24000 would exceed the 16384 per-side limit, and the area
    // cap bites even sooner: sqrt(1e8 / 48e6) ≈ 1.44.
    expect(CanvasExportService.clampPixelRatio(huge, 3)).toBeCloseTo(1.443, 2);
    // Small regions are left alone.
    expect(
      CanvasExportService.clampPixelRatio(
        { x: 0, y: 0, width: 1000, height: 1600 },
        3
      )
    ).toBe(3);

    canvasService.activeConfig.mockReturnValue({
      elementId: 'e1',
      layers: [],
      objects: [],
      frames: [huge],
    });
    service.exportFrameAsPng({ ...frame, ...huge }, 3);
    const call = renderer.stage!.toDataURL.mock.calls.at(-1)![0] as {
      pixelRatio: number;
    };
    expect(call.pixelRatio).toBeLessThan(3);
  });

  it('does nothing when stage is null', () => {
    renderer.stage = null;
    expect(service.exportAsPng('x')).toBe(false);
    expect(service.exportFrameAsPng(frame)).toBe(false);
  });

  it('does nothing for SVG when no active config', async () => {
    const createElement = vi.spyOn(document, 'createElement');
    await service.exportAsSvg('x');
    expect(createElement).not.toHaveBeenCalled();
    createElement.mockRestore();
  });
});
