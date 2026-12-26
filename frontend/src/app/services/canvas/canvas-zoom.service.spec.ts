import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { CanvasService } from './canvas.service';
import { CanvasRendererService } from './canvas-renderer.service';
import { CanvasZoomService } from './canvas-zoom.service';

function createStageStub() {
  const state = { x: 0, y: 0, scale: 1 };
  return {
    width: vi.fn(() => 400),
    height: vi.fn(() => 200),
    scaleX: vi.fn(() => state.scale),
    x: vi.fn(() => state.x),
    y: vi.fn(() => state.y),
    scale: vi.fn((v?: { x: number; y: number }) => {
      if (v) state.scale = v.x;
      return state.scale;
    }),
    position: vi.fn((v?: { x: number; y: number }) => {
      if (v) {
        state.x = v.x;
        state.y = v.y;
      }
      return { x: state.x, y: state.y };
    }),
  };
}

describe('CanvasZoomService', () => {
  let service: CanvasZoomService;
  let mockRenderer: { stage: unknown; konvaLayers: Map<string, unknown> };
  let mockCanvasService: { activeConfig: ReturnType<typeof signal> };

  beforeEach(() => {
    mockRenderer = { stage: null, konvaLayers: new Map() };
    mockCanvasService = { activeConfig: signal(null) };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        CanvasZoomService,
        { provide: CanvasService, useValue: mockCanvasService },
        { provide: CanvasRendererService, useValue: mockRenderer },
      ],
    });
    service = TestBed.inject(CanvasZoomService);
  });

  describe('zoomIn / zoomOut', () => {
    it('returns null when stage is missing', () => {
      expect(service.zoomIn()).toBeNull();
      expect(service.zoomOut()).toBeNull();
    });

    it('zooms in around the stage center', () => {
      const stage = createStageStub();
      mockRenderer.stage = stage;
      const result = service.zoomIn();
      expect(result).toBeCloseTo(1.1);
      expect(stage.scale).toHaveBeenCalledWith({ x: 1.1, y: 1.1 });
    });

    it('zooms out around the stage center', () => {
      const stage = createStageStub();
      mockRenderer.stage = stage;
      const result = service.zoomOut();
      expect(result).toBeCloseTo(1 / 1.1);
    });
  });

  describe('zoomToPoint', () => {
    it('returns null when stage is missing', () => {
      expect(service.zoomToPoint({ x: 0, y: 0 }, 1.5)).toBeNull();
    });

    it('clamps to MIN_ZOOM and MAX_ZOOM', () => {
      const stage = createStageStub();
      mockRenderer.stage = stage;
      // huge factor → clamped to MAX_ZOOM
      const upper = service.zoomToPoint({ x: 0, y: 0 }, 1e6);
      expect(upper).toBe(CanvasZoomService.MAX_ZOOM);
      // tiny factor → clamped to MIN_ZOOM
      const lower = service.zoomToPoint({ x: 0, y: 0 }, 1e-12);
      expect(lower).toBe(CanvasZoomService.MIN_ZOOM);
    });
  });

  describe('fitAll', () => {
    it('returns null when stage is missing', () => {
      expect(service.fitAll()).toBeNull();
    });

    it('resets stage when there are no objects', () => {
      const stage = createStageStub();
      mockRenderer.stage = stage;
      mockCanvasService.activeConfig.set({ objects: [], layers: [] });

      const result = service.fitAll();
      expect(result).toBe(1);
      expect(stage.position).toHaveBeenCalledWith({ x: 0, y: 0 });
      expect(stage.scale).toHaveBeenCalledWith({ x: 1, y: 1 });
    });

    it('returns null when no visible layer has content', () => {
      const stage = createStageStub();
      mockRenderer.stage = stage;
      mockCanvasService.activeConfig.set({
        objects: [{ id: 'o1' }],
        layers: [],
      });

      const layer = {
        visible: vi.fn(() => false),
        getClientRect: vi.fn(() => ({ x: 0, y: 0, width: 0, height: 0 })),
      };
      mockRenderer.konvaLayers.set('l1', layer);

      expect(service.fitAll()).toBeNull();
    });

    it('fits visible layer content into the viewport', () => {
      const stage = createStageStub();
      mockRenderer.stage = stage;
      mockCanvasService.activeConfig.set({
        objects: [{ id: 'o1' }],
        layers: [],
      });

      const layer = {
        visible: vi.fn(() => true),
        getClientRect: vi.fn(() => ({ x: 0, y: 0, width: 100, height: 50 })),
      };
      mockRenderer.konvaLayers.set('l1', layer);

      const scale = service.fitAll();
      expect(scale).not.toBeNull();
      expect(stage.scale).toHaveBeenCalled();
      expect(stage.position).toHaveBeenCalled();
    });
  });

  describe('fitOnOpening', () => {
    const open = (width: number, height: number) => {
      const stage = createStageStub();
      mockRenderer.stage = stage;
      mockCanvasService.activeConfig.set({
        objects: [{ id: 'o1' }],
        layers: [],
      });
      mockRenderer.konvaLayers.set('l1', {
        visible: vi.fn(() => true),
        getClientRect: vi.fn(() => ({ x: 10, y: 10, width, height })),
      });
      return stage;
    };

    it('leaves a canvas alone that is in view at 100%', () => {
      const stage = open(100, 50);
      expect(service.fitOnOpening()).toBeNull();
      expect(stage.scale).not.toHaveBeenCalled();
    });

    it('zooms out to show all of a larger one', () => {
      const stage = open(5000, 3000);
      const scale = service.fitOnOpening();
      expect(scale).toBeLessThan(1);
      expect(stage.scale).toHaveBeenCalledWith({ x: scale, y: scale });
    });

    it.each([
      [0, 200],
      [400, 80],
    ])('leaves the view alone without room (%i x %i)', (width, height) => {
      const stage = open(5000, 3000);
      stage.width.mockReturnValue(width);
      stage.height.mockReturnValue(height);
      expect(service.fitOnOpening()).toBeNull();
      expect(stage.scale).not.toHaveBeenCalled();
      expect(stage.position).not.toHaveBeenCalled();
    });

    it('does nothing for an empty canvas', () => {
      const stage = createStageStub();
      mockRenderer.stage = stage;
      mockCanvasService.activeConfig.set({ objects: [], layers: [] });
      expect(service.fitOnOpening()).toBeNull();
      expect(stage.scale).not.toHaveBeenCalled();
    });
  });

  describe('fitAll with pins on the annotations overlay', () => {
    it('includes the annotations layer so a pins-only canvas still fits', () => {
      const stage = createStageStub();
      mockRenderer.stage = stage;
      mockCanvasService.activeConfig.set({
        objects: [{ id: 'p1', type: 'pin' }],
        layers: [],
      });
      // Artwork layer is empty; only the annotations overlay has content.
      mockRenderer.konvaLayers.set('l1', {
        visible: vi.fn(() => true),
        getClientRect: vi.fn(() => ({ x: 0, y: 0, width: 0, height: 0 })),
      });
      (mockRenderer as { annotationsLayer?: unknown }).annotationsLayer = {
        visible: vi.fn(() => true),
        getClientRect: vi.fn(() => ({ x: 500, y: 300, width: 24, height: 24 })),
      };

      expect(service.fitAll()).not.toBeNull();
      expect(stage.position).toHaveBeenCalled();
    });
  });

  describe('resetZoom', () => {
    it('returns null when stage is missing', () => {
      expect(service.resetZoom()).toBeNull();
    });

    it('resets scale to 1 and position to origin', () => {
      const stage = createStageStub();
      stage.scale({ x: 3, y: 3 });
      stage.position({ x: 100, y: 50 });
      mockRenderer.stage = stage;

      const result = service.resetZoom();
      expect(result).toBe(1);
      expect(stage.scale).toHaveBeenLastCalledWith({ x: 1, y: 1 });
      expect(stage.position).toHaveBeenLastCalledWith({ x: 0, y: 0 });
    });
  });
});
