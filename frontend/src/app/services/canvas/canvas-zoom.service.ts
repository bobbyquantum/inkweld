import { inject, Injectable } from '@angular/core';
import { CanvasService } from '@services/canvas/canvas.service';
import { CanvasRendererService } from '@services/canvas/canvas-renderer.service';

import { layersContentBounds } from './canvas-bounds';

/** Min/max zoom levels */
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 20;

/** Zoom step multiplier for wheel events */
const ZOOM_STEP = 1.1;

/**
 * Stage zoom and pan operations: in/out, fit-all and zoom-to-point.
 *
 * All methods return the new zoom level so the host component can update
 * its `zoomLevel` signal. Returns `null` when no work was performed (no
 * stage, empty content, etc.).
 */
@Injectable()
export class CanvasZoomService {
  static readonly MIN_ZOOM = MIN_ZOOM;
  static readonly MAX_ZOOM = MAX_ZOOM;
  static readonly ZOOM_STEP = ZOOM_STEP;

  private readonly canvasService = inject(CanvasService);
  private readonly canvasRenderer = inject(CanvasRendererService);

  zoomIn(): number | null {
    const stage = this.canvasRenderer.stage;
    if (!stage) return null;
    const center = { x: stage.width() / 2, y: stage.height() / 2 };
    return this.zoomToPoint(center, ZOOM_STEP);
  }

  zoomOut(): number | null {
    const stage = this.canvasRenderer.stage;
    if (!stage) return null;
    const center = { x: stage.width() / 2, y: stage.height() / 2 };
    return this.zoomToPoint(center, 1 / ZOOM_STEP);
  }

  /** Reset the stage to 100% zoom centred at the origin. */
  resetZoom(): number | null {
    const stage = this.canvasRenderer.stage;
    if (!stage) return null;
    stage.scale({ x: 1, y: 1 });
    stage.position({ x: 0, y: 0 });
    return 1;
  }

  /**
   * Show the whole of a canvas that is opened for the first time on this
   * device, when at 100% part of it would be out of view. Leaves the view
   * alone otherwise, and returns null.
   */
  fitOnOpening(): number | null {
    const stage = this.canvasRenderer.stage;
    const bounds = this.contentBounds();
    if (!stage || !bounds) return null;
    const inView =
      bounds.minX >= 0 &&
      bounds.minY >= 0 &&
      bounds.maxX <= stage.width() &&
      bounds.maxY <= stage.height();
    return inView ? null : this.fitAll(1);
  }

  fitAll(maxZoom = MAX_ZOOM): number | null {
    const stage = this.canvasRenderer.stage;
    if (!stage) return null;

    const config = this.canvasService.activeConfig();
    const hasFrames = (config?.frames?.length ?? 0) > 0;
    if (!config || (config.objects.length === 0 && !hasFrames)) {
      stage.position({ x: 0, y: 0 });
      stage.scale({ x: 1, y: 1 });
      return 1;
    }

    const bounds = this.contentBounds();
    if (!bounds) return null;
    const { minX, minY, maxX, maxY } = bounds;

    const contentWidth = maxX - minX;
    const contentHeight = maxY - minY;
    const padding = 40;
    const roomX = stage.width() - padding * 2;
    const roomY = stage.height() - padding * 2;
    // Without room the scale would be zero or negative, which mirrors it all.
    if (roomX <= 0 || roomY <= 0) return null;

    const scaleX = roomX / Math.max(contentWidth, 1);
    const scaleY = roomY / Math.max(contentHeight, 1);
    const scale = Math.min(scaleX, scaleY, maxZoom);

    stage.scale({ x: scale, y: scale });
    stage.position({
      x: -minX * scale + padding + (roomX - contentWidth * scale) / 2,
      y: -minY * scale + padding + (roomY - contentHeight * scale) / 2,
    });
    return scale;
  }

  zoomToPoint(point: { x: number; y: number }, factor: number): number | null {
    const stage = this.canvasRenderer.stage;
    if (!stage) return null;

    const oldScale = stage.scaleX();
    const newScale = Math.min(Math.max(oldScale * factor, MIN_ZOOM), MAX_ZOOM);

    const mousePointTo = {
      x: (point.x - stage.x()) / oldScale,
      y: (point.y - stage.y()) / oldScale,
    };

    stage.scale({ x: newScale, y: newScale });
    stage.position({
      x: point.x - mousePointTo.x * newScale,
      y: point.y - mousePointTo.y * newScale,
    });
    return newScale;
  }

  /** Everything drawn plus the visible frames, or null when there is nothing. */
  private contentBounds(): {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  } | null {
    // Pins render on the annotations overlay, outside the artwork layers.
    const bounds = layersContentBounds([
      ...this.canvasRenderer.konvaLayers.values(),
      this.canvasRenderer.annotationsLayer,
    ]);
    let minX = bounds ? bounds.x : Infinity,
      minY = bounds ? bounds.y : Infinity,
      maxX = bounds ? bounds.x + bounds.width : -Infinity,
      maxY = bounds ? bounds.y + bounds.height : -Infinity;

    // A frame far from the drawn content (or on an empty canvas) still
    // deserves to be brought into view — frames define the page/exports.
    for (const frame of this.canvasService.activeConfig()?.frames ?? []) {
      if (!frame.visible) continue;
      minX = Math.min(minX, frame.x);
      minY = Math.min(minY, frame.y);
      maxX = Math.max(maxX, frame.x + frame.width);
      maxY = Math.max(maxY, frame.y + frame.height);
    }

    return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
  }
}
