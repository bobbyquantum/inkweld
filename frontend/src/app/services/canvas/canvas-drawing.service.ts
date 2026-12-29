import { computed, inject, Injectable, signal } from '@angular/core';
import {
  type CanvasLayer,
  type CanvasObject,
  type CanvasPath,
  type CanvasShape,
  type CanvasTool,
  type CanvasToolSettings,
  isBackgroundImage,
} from '@models/canvas.model';
import Konva from 'konva';
import { nanoid } from 'nanoid';

import { browserTextMeasurer } from '../../pages/project/tabs/canvas/canvas-svg-export';
import {
  buildInkOutline,
  MIN_SAMPLE_DISTANCE,
  normalizeToOrigin,
  pickAt,
  rawWidthFactor,
  refineByCurve,
  refineByValue,
  roundCoords,
  sampleWidthFactor,
  simplifyIndices,
  smoothPath,
} from '../../pages/project/tabs/canvas/ink-stroke';
import { CanvasService } from './canvas.service';
import {
  type CanvasPoint,
  type EraserWipe,
  hidesWhatIsBelow,
  isOnArea,
  type ObjectOutline,
  objectOutline,
  wipeTouches,
} from './canvas-eraser';
import { CanvasRendererService } from './canvas-renderer.service';

/** Callbacks the host supplies for things only it can decide. */
export interface DrawingHandlers {
  /** Resolve the layer id new objects should be added to, or '' for none. */
  ensureLayer(): string;
  /** Current pointer position in canvas-space, or null. */
  pointer(): { x: number; y: number } | null;
  /** Called after the user completes a rect-select. */
  onRectSelect(rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): void;
  /** Called after a rect-select that was too small to mean anything. */
  onClearSelection(): void;
}

/**
 * The parts of a pointer event the drawing tools care about. Supplied by the
 * stage event service; every field is optional so callers (and tests) can pass
 * nothing and get sensible mouse-like behaviour.
 */
export interface DrawInput {
  /** Stylus pressure, 0–1. Mouse and touch report a constant 0.5. */
  pressure?: number;
  /** `pen`, `mouse` or `touch`. */
  pointerType?: string;
  /** Constrain: 15° angle snapping for lines, square/circle for boxes. */
  shiftKey?: boolean;
  /** Draw boxes and ellipses outward from the start point. */
  altKey?: boolean;
  /**
   * Where the pointer was since the last event, as steps (px on the screen)
   * from where it is now. Browsers report a move once per picture that they
   * draw, and a pen or a busy page gets far between two of them.
   */
  passed?: { dx: number; dy: number }[];
}

/**
 * How far (px on the screen) a drag has to go to be one. Anything shorter is
 * a click whose pointer trembled.
 */
const RECT_SELECT_MIN_PX = 2;
const DRAG_MIN_PX = 5;

/** Screen-space radius (px) within which a pen click closes the polygon. */
const POLYGON_CLOSE_PX = 10;

/** Screen-space distance (px) under which a pen click is a duplicate vertex. */
const POLYGON_DEDUPE_PX = 4;

/** Angle increment (radians) lines snap to while Shift is held. */
const ANGLE_SNAP = Math.PI / 12;

/** Opacity applied to objects marked for erasure before the sweep commits. */
const ERASE_PREVIEW_OPACITY = 0.15;

/** Coordinate precision persisted for freehand strokes. */
const STROKE_PRECISION = 2;

/**
 * How far a stored stroke may stray from what was drawn: this share of its
 * width, and at least and at most so many px on the screen. Half a px is what
 * the places of a mouse are rounded to, and more gives a thick line lumps.
 */
const STROKE_TOLERANCE = { share: 0.08, minPx: 0.15, maxPx: 0.5 };

/** The spline tension with which a few places of a circle give a round one. */
const ROUND_TENSION = 0.35;

/** How much of a line (px on the screen), on both sides, evens it out at most. */
const MAX_SMOOTHING_PX = 12;

/**
 * Width-factor change worth keeping a sample for, as a fraction of full width.
 * With a thick pen it is less: its edges have the stroke's tolerance as well.
 */
const PRESSURE_TOLERANCE = 0.07;

/**
 * What the amount of smoothing (0 to 1) does to a freehand line. Up to its
 * default it only bends the line between the places that the pointer has
 * reported. From there on, it evens out the wobbles of the hand as well.
 */
function strokeSmoothing(amount: number): { tension: number; reach: number } {
  const beyond = Math.max(amount - ROUND_TENSION, 0) / (1 - ROUND_TENSION);
  return {
    tension: Math.min(amount, ROUND_TENSION),
    reach: beyond * MAX_SMOOTHING_PX,
  };
}

/** One use of the eraser, from pressing down to letting go. */
interface Erasure {
  /** Where it began. */
  start: CanvasPoint | null;
  /** Where the eraser was last seen. Null while it is off the canvas. */
  last: CanvasPoint | null;
  /** Whether it has stayed in its place so far. */
  isClick: boolean;
  /** What it has touched. */
  readonly ids: Set<string>;
  /** What the objects draw. Kept, because every move asks for all of them. */
  readonly outlines: Map<CanvasObject, ObjectOutline>;
  readonly measureText: ReturnType<typeof browserTextMeasurer>;
}

/** An object with the layer that it is on. */
interface PlacedObject {
  obj: CanvasObject;
  layer: CanvasLayer;
}

/**
 * Owns the drawing-tool state machine: free-draw, line, shape, eraser and
 * rect-select.
 *
 * The host component is responsible for stage/draggable management and for
 * selection mutation (via {@link DrawingHandlers}); this service only knows
 * about Konva nodes it created and the model objects it persists.
 *
 * In-progress geometry is drawn on the renderer's preview layer, so a stroke
 * over a large image doesn't force that image to redraw on every sample.
 */
@Injectable()
export class CanvasDrawingService {
  private readonly canvasService = inject(CanvasService);
  private readonly canvasRenderer = inject(CanvasRendererService);

  // Free-draw state
  private drawingPoints: number[] = [];
  private widthFactors: number[] = [];
  private lastSample: { x: number; y: number; time: number } | null = null;
  private lastWidthFactor = 1;
  /** How wide the pen got at the place where it came down. */
  private dotWidthFactor = 1;

  // Shared preview state
  private drawingLine: Konva.Line | null = null;
  private drawingShape: Konva.Node | null = null;
  private drawingStartPos: { x: number; y: number } | null = null;

  // Rect-select state
  private rectSelectRect: Konva.Rect | null = null;
  private rectSelectStart: { x: number; y: number } | null = null;

  // Polygon pen state (click-to-place vertices, not drag-driven)
  private readonly polygonPoints = signal<readonly number[]>([]);
  /** Vertices that were taken back, the last one at the end. */
  private readonly takenVertices = signal<readonly CanvasPoint[]>([]);
  private polygonPreview: Konva.Line | null = null;
  private polygonStartHandle: Konva.Circle | null = null;

  /** The eraser at work, or null. */
  private erasure: Erasure | null = null;

  /** Whether the outline of a polygon has been begun and not closed yet. */
  readonly isTracing = computed(() => this.polygonPoints().length > 0);

  /** Whether a vertex was taken back that can be set again. */
  readonly canRestoreVertex = computed(() => this.takenVertices().length > 0);

  // Visible-for-tests helpers ────────────────────────────────────────────
  /** Whether a draw operation is currently in progress. */
  isDrawing(): boolean {
    return this.isPressed() || this.isTracing();
  }

  /** Whether a pointer that is held down draws, selects or erases. */
  isPressed(): boolean {
    return (
      !!this.drawingLine ||
      !!this.drawingShape ||
      !!this.rectSelectRect ||
      !!this.erasure
    );
  }

  /**
   * Begin a draw operation if `tool` is one of the drawing tools. Returns
   * true when the host should disable stage-dragging.
   */
  start(
    tool: CanvasTool,
    settings: CanvasToolSettings,
    h: DrawingHandlers,
    input?: DrawInput
  ): boolean {
    if (
      tool !== 'draw' &&
      tool !== 'line' &&
      tool !== 'shape' &&
      tool !== 'eraser' &&
      tool !== 'rectSelect'
    )
      return false;

    // Another pointer can still be drawing, such as a palm before the pen.
    this.cancelStroke();

    if (tool === 'rectSelect') {
      this.initRectSelect(h);
      return true;
    }

    if (tool === 'eraser') {
      this.startErasing(h, settings);
      return true;
    }

    const pos = h.pointer();
    if (!pos) return true;

    const layerId = h.ensureLayer();
    if (!layerId) return true;
    const kLayer = this.canvasRenderer.konvaLayers.get(layerId);
    if (!kLayer) return true;

    const previewLayer = this.canvasRenderer.previewLayer ?? kLayer;

    if (tool === 'draw') this.initFreeDraw(pos, settings, previewLayer, input);
    else if (tool === 'line') this.initLineDraw(pos, settings, previewLayer);
    else this.initShapeDraw(pos, settings, previewLayer);

    return true;
  }

  /** Continue an in-progress draw operation. */
  move(
    tool: CanvasTool,
    settings: CanvasToolSettings,
    h: DrawingHandlers,
    input?: DrawInput
  ): void {
    if (this.erasure && tool === 'eraser') {
      this.wipe(this.erasure, h, settings);
      return;
    }

    const pos = h.pointer();
    if (!pos) return;

    if (this.rectSelectRect && this.rectSelectStart) {
      this.moveRectSelect(pos);
      return;
    }

    if (this.drawingLine) {
      if (tool === 'draw') this.sampleFreeDraw(pos, settings, input);
      else if (this.drawingStartPos) {
        const end = CanvasDrawingService.constrainLine(
          this.drawingStartPos,
          pos,
          input
        );
        this.drawingLine.points([
          this.drawingStartPos.x,
          this.drawingStartPos.y,
          end.x,
          end.y,
        ]);
      }
      this.drawingLine.getLayer()?.batchDraw();
    }

    if (this.drawingShape && this.drawingStartPos) {
      this.moveShape(pos, settings, input);
      this.drawingShape.getLayer()?.batchDraw();
    }
  }

  /**
   * Finalize an in-progress draw operation.
   *
   * Returns whether the drag did something: committed an object or selected a
   * rectangle. A drag that ends on the stage is followed by a browser `click`,
   * and the host places a default-sized shape or clears the selection on click,
   * so it has to skip the click that is the tail of such a drag.
   */
  end(
    tool: CanvasTool,
    settings: CanvasToolSettings,
    h: DrawingHandlers
  ): boolean {
    if (this.erasure) {
      this.commitErasure(this.erasure);
      return false;
    }
    if (this.rectSelectRect && this.rectSelectStart) {
      return this.finalizeRectSelect(h);
    }
    if (this.drawingLine && tool === 'draw') {
      return this.finalizeFreeDraw(settings, h);
    }
    if (this.drawingLine && tool === 'line') {
      return this.finalizeLineDraw(settings, h);
    }
    if (this.drawingLine && tool === 'shape') {
      return this.finalizeLineShapeDraw(settings, h);
    }
    if (this.drawingShape && tool === 'shape') {
      return this.finalizeRectShapeDraw(settings, h);
    }
    return false;
  }

  /**
   * The pointer has left the canvas with its button down. Where it comes back
   * is another place, so the eraser takes nothing on the way there.
   */
  pointerLeft(): void {
    if (this.erasure) this.erasure.last = null;
  }

  // ─── Polygon pen (click-to-place vertices) ───────────────────────────────

  /**
   * Handle a pen-tool click: add a vertex, or — when the click lands on the
   * first vertex of a loop with at least three points — close and commit the
   * polygon. Returns true when a polygon was committed.
   */
  addPolygonVertex(settings: CanvasToolSettings, h: DrawingHandlers): boolean {
    const pos = h.pointer();
    if (!pos) return false;

    const points = this.polygonPoints();

    if (points.length >= 4) {
      const closeDistance = this.onCanvas(POLYGON_CLOSE_PX);
      if (Math.hypot(pos.x - points[0], pos.y - points[1]) <= closeDistance) {
        // Closing needs at least three vertices; until then a click on the
        // first vertex is ignored so it can't become a degenerate loop.
        if (points.length >= 6) return this.finishPolygon(settings, h);
        return false;
      }
    }

    // A second click on the last vertex (i.e. a double-click) closes the
    // loop. Konva's own dblclick event is unusable here: it fires on any two
    // clicks within 400ms regardless of position, so quick vertex placement
    // would constantly "double-click".
    if (points.length >= 2) {
      const dedupeDistance = this.onCanvas(POLYGON_DEDUPE_PX);
      const lastX = points.at(-2)!;
      const lastY = points.at(-1)!;
      if (Math.hypot(pos.x - lastX, pos.y - lastY) <= dedupeDistance) {
        if (points.length >= 6) return this.finishPolygon(settings, h);
        return false;
      }
    }

    this.polygonPoints.set([...points, pos.x, pos.y]);
    this.takenVertices.set([]);
    this.ensurePolygonPreview(pos);
    this.updatePolygonPreview(pos);
    return false;
  }

  /** Take back the vertex that was set last. Without any left it is over. */
  takeBackVertex(): void {
    const points = this.polygonPoints();
    if (points.length <= 2) {
      this.clearPolygonPreview();
      this.canvasRenderer.previewLayer?.batchDraw();
      return;
    }
    const vertex = { x: points.at(-2)!, y: points.at(-1)! };
    this.takenVertices.update(taken => [...taken, vertex]);
    this.polygonPoints.set(points.slice(0, -2));
    this.updatePolygonPreview();
  }

  /** Set the vertex again that was taken back last. */
  restoreVertex(): void {
    const vertex = this.takenVertices().at(-1);
    if (!vertex) return;
    this.takenVertices.update(taken => taken.slice(0, -1));
    this.polygonPoints.update(points => [...points, vertex.x, vertex.y]);
    this.updatePolygonPreview();
  }

  /** Rubber-band the pending segment to the cursor. */
  updatePolygonCursor(pos: { x: number; y: number } | null): void {
    if (!this.polygonPreview || !pos) return;
    this.updatePolygonPreview(pos);
  }

  /**
   * Close and commit the polygon (double-click, or a click on the first
   * vertex). Loops with fewer than three vertices are abandoned instead.
   * Returns true when a polygon was committed.
   */
  finishPolygon(settings: CanvasToolSettings, h: DrawingHandlers): boolean {
    const points = this.polygonPoints();
    this.clearPolygonPreview();
    this.canvasRenderer.previewLayer?.batchDraw();

    if (points.length < 6) return false;
    const layerId = h.ensureLayer();
    if (!layerId) return false;

    let minX = Infinity;
    let minY = Infinity;
    for (let i = 0; i < points.length; i += 2) {
      minX = Math.min(minX, points[i]);
      minY = Math.min(minY, points[i + 1]);
    }
    let maxX = -Infinity;
    let maxY = -Infinity;
    const relative: number[] = [];
    for (let i = 0; i < points.length; i += 2) {
      relative.push(points[i] - minX, points[i + 1] - minY);
      maxX = Math.max(maxX, points[i]);
      maxY = Math.max(maxY, points[i + 1]);
    }

    const polygon: CanvasShape = {
      id: nanoid(),
      layerId,
      type: 'shape',
      shapeType: 'polygon',
      x: minX,
      y: minY,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
      width: maxX - minX,
      height: maxY - minY,
      points: relative,
      stroke: settings.stroke,
      strokeWidth: settings.strokeWidth,
      fill: settings.fillEnabled ? settings.fill : undefined,
      opacity: settings.opacity,
    };
    this.canvasService.addObject(polygon);
    return true;
  }

  private ensurePolygonPreview(firstPos: { x: number; y: number }): void {
    if (this.polygonPreview) return;
    const previewLayer = this.canvasRenderer.previewLayer;
    if (!previewLayer) return;

    // The in-progress loop draws in the marquee accent, not the user's
    // stroke colour — a dark stroke would vanish against a dark canvas.
    this.polygonPreview = new Konva.Line({
      points: [],
      stroke: '#1976d2',
      strokeWidth: 1.5,
      dash: [6, 4],
      strokeScaleEnabled: false,
      lineCap: 'round',
      lineJoin: 'round',
      listening: false,
    });
    previewLayer.add(this.polygonPreview);

    // Mark the first vertex so "click here to close" is discoverable.
    this.polygonStartHandle = new Konva.Circle({
      x: firstPos.x,
      y: firstPos.y,
      fill: '#fff',
      stroke: '#1976d2',
      strokeWidth: 1.5,
      strokeScaleEnabled: false,
      listening: false,
    });
    previewLayer.add(this.polygonStartHandle);
  }

  /**
   * Draw the outline so far, up to the pointer. After a vertex was taken back
   * it ends at the one before until the pointer moves: a finger has gone.
   */
  private updatePolygonPreview(cursor?: { x: number; y: number }): void {
    if (!this.polygonPreview) return;
    const points = [...this.polygonPoints()];
    if (cursor) points.push(cursor.x, cursor.y);
    this.polygonPreview.points(points);
    // The mark keeps its size on the screen when the canvas is zoomed.
    this.polygonStartHandle?.radius(this.onCanvas(POLYGON_CLOSE_PX / 2));
    this.polygonPreview.getLayer()?.batchDraw();
  }

  private clearPolygonPreview(): void {
    this.polygonPoints.set([]);
    this.takenVertices.set([]);
    this.polygonPreview?.destroy();
    this.polygonPreview = null;
    this.polygonStartHandle?.destroy();
    this.polygonStartHandle = null;
  }

  /**
   * Abandon whatever is in progress without persisting it, the outline of a
   * region too: the user pressed Escape or took another tool.
   */
  cancel(): void {
    this.clearPolygonPreview();
    this.cancelStroke();
  }

  /**
   * Abandon what the pressed pointer is drawing, because the pointer is lost
   * (window blur, pointer cancel) or a second finger came down to zoom. The
   * corners of a region were set before, one by one, and stay.
   */
  cancelStroke(): void {
    this.drawingLine?.destroy();
    this.drawingLine = null;
    this.drawingShape?.destroy();
    this.drawingShape = null;
    this.drawingStartPos = null;
    this.drawingPoints = [];
    this.widthFactors = [];
    this.lastSample = null;

    if (this.rectSelectRect) {
      this.rectSelectRect.destroy();
      this.rectSelectRect = null;
      this.rectSelectStart = null;
    }

    if (this.erasure) this.restoreErased(this.erasure);
    this.erasure = null;

    this.canvasRenderer.previewLayer?.batchDraw();
    this.canvasRenderer.selectionLayer?.batchDraw();
  }

  // ── Constraints ───────────────────────────────────────────────────────

  /** Snap a line's end point to 15° increments while Shift is held. */
  static constrainLine(
    start: { x: number; y: number },
    end: { x: number; y: number },
    input?: DrawInput
  ): { x: number; y: number } {
    if (!input?.shiftKey) return end;

    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) return end;

    const angle = Math.round(Math.atan2(dy, dx) / ANGLE_SNAP) * ANGLE_SNAP;
    return {
      x: start.x + Math.cos(angle) * length,
      y: start.y + Math.sin(angle) * length,
    };
  }

  /**
   * Resolve the box a rect/ellipse drag describes. Shift forces a square,
   * Alt grows the box outward from the start point instead of from a corner.
   */
  static constrainBox(
    start: { x: number; y: number },
    end: { x: number; y: number },
    input?: DrawInput
  ): { x: number; y: number; width: number; height: number } {
    let dx = end.x - start.x;
    let dy = end.y - start.y;

    if (input?.shiftKey) {
      const size = Math.max(Math.abs(dx), Math.abs(dy));
      dx = Math.sign(dx || 1) * size;
      dy = Math.sign(dy || 1) * size;
    }

    if (input?.altKey) {
      return {
        x: start.x - Math.abs(dx),
        y: start.y - Math.abs(dy),
        width: Math.abs(dx) * 2,
        height: Math.abs(dy) * 2,
      };
    }

    return {
      x: Math.min(start.x, start.x + dx),
      y: Math.min(start.y, start.y + dy),
      width: Math.abs(dx),
      height: Math.abs(dy),
    };
  }

  // ── Init helpers ──────────────────────────────────────────────────────

  private initRectSelect(h: DrawingHandlers): void {
    const pos = h.pointer();
    if (!pos) return;
    this.rectSelectStart = pos;
    this.rectSelectRect = new Konva.Rect({
      x: pos.x,
      y: pos.y,
      width: 0,
      height: 0,
      stroke: '#1976d2',
      strokeWidth: 1,
      dash: [6, 3],
      fill: 'rgba(25,118,210,0.08)',
      listening: false,
    });
    this.canvasRenderer.selectionLayer?.add(this.rectSelectRect);
  }

  private initFreeDraw(
    pos: { x: number; y: number },
    settings: CanvasToolSettings,
    kLayer: Konva.Layer,
    input?: DrawInput
  ): void {
    this.drawingPoints = [pos.x, pos.y];
    this.lastSample = { x: pos.x, y: pos.y, time: Date.now() };
    // Seed from the raw sample: a pen put down hard should start thick rather
    // than ease into it.
    this.lastWidthFactor = settings.pressure
      ? rawWidthFactor(input?.pressure, input?.pointerType, 0)
      : 1;
    this.widthFactors = [this.lastWidthFactor];
    this.dotWidthFactor = this.lastWidthFactor;

    const { tension } = strokeSmoothing(settings.tension);
    this.drawingLine = new Konva.Line({
      stroke: settings.stroke,
      strokeWidth: settings.strokeWidth,
      points: this.drawingPoints,
      lineCap: 'round',
      lineJoin: 'round',
      // The outline of ink that swells is smoothed before it gets here.
      tension: settings.pressure ? 0 : tension,
      opacity: settings.opacity,
      listening: false,
      perfectDrawEnabled: false,
      shadowForStrokeEnabled: false,
    });
    kLayer.add(this.drawingLine);
  }

  private initLineDraw(
    pos: { x: number; y: number },
    settings: CanvasToolSettings,
    kLayer: Konva.Layer
  ): void {
    this.drawingStartPos = pos;
    this.drawingLine = new Konva.Line({
      stroke: settings.stroke,
      strokeWidth: settings.strokeWidth,
      points: [pos.x, pos.y, pos.x, pos.y],
      lineCap: 'round',
      opacity: settings.opacity,
      listening: false,
    });
    kLayer.add(this.drawingLine);
  }

  private initShapeDraw(
    pos: { x: number; y: number },
    settings: CanvasToolSettings,
    kLayer: Konva.Layer
  ): void {
    this.drawingStartPos = pos;
    const shapeType = settings.shapeType;
    const fill = settings.fillEnabled ? settings.fill : undefined;

    if (shapeType === 'arrow' || shapeType === 'line') {
      this.drawingLine = new Konva.Arrow({
        stroke: settings.stroke,
        strokeWidth: settings.strokeWidth,
        points: [pos.x, pos.y, pos.x, pos.y],
        fill: settings.stroke,
        opacity: settings.opacity,
        listening: false,
        pointerLength: shapeType === 'arrow' ? 10 : 0,
        pointerWidth: shapeType === 'arrow' ? 10 : 0,
      });
      kLayer.add(this.drawingLine);
    } else if (shapeType === 'ellipse') {
      this.drawingShape = new Konva.Ellipse({
        x: pos.x,
        y: pos.y,
        radiusX: 0,
        radiusY: 0,
        fill,
        stroke: settings.stroke,
        strokeWidth: settings.strokeWidth,
        opacity: settings.opacity,
        listening: false,
      });
      kLayer.add(this.drawingShape as Konva.Ellipse);
    } else {
      this.drawingShape = new Konva.Rect({
        x: pos.x,
        y: pos.y,
        width: 0,
        height: 0,
        fill,
        stroke: settings.stroke,
        strokeWidth: settings.strokeWidth,
        opacity: settings.opacity,
        listening: false,
      });
      kLayer.add(this.drawingShape as Konva.Rect);
    }
  }

  // ── Move helpers ──────────────────────────────────────────────────────

  private moveRectSelect(pos: { x: number; y: number }): void {
    const rect = this.rectSelectRect;
    const start = this.rectSelectStart;
    if (!rect || !start) return;

    rect.x(Math.min(start.x, pos.x));
    rect.y(Math.min(start.y, pos.y));
    rect.width(Math.abs(pos.x - start.x));
    rect.height(Math.abs(pos.y - start.y));
    this.canvasRenderer.selectionLayer?.batchDraw();
  }

  /**
   * Add a sample to the current stroke if it is far enough from the last one.
   *
   * Recording every pointer event produced thousands of near-duplicate
   * coordinates per stroke; the distance gate keeps the stream proportional to
   * the ink actually drawn, at any zoom level.
   */
  private sampleFreeDraw(
    pos: CanvasPoint,
    settings: CanvasToolSettings,
    input?: DrawInput
  ): void {
    const line = this.drawingLine;
    const last = this.lastSample;
    if (!line || !last) return;

    const now = Date.now();
    const places = this.placesSince(last, pos, settings, input);
    const end = places.at(-1);
    if (!end) {
      this.pressDot(settings, input);
      return;
    }

    const widthBefore = this.lastWidthFactor;
    if (settings.pressure) {
      const elapsed = Math.max(now - last.time, 1);
      this.lastWidthFactor = sampleWidthFactor(
        input?.pressure,
        input?.pointerType,
        (end.distance * this.stageScale()) / elapsed,
        widthBefore
      );
    }

    const growth = (this.lastWidthFactor - widthBefore) / end.distance;
    for (const { x, y, distance } of places) {
      this.drawingPoints.push(x, y);
      this.widthFactors.push(widthBefore + growth * distance);
    }
    this.lastSample = { x: end.x, y: end.y, time: now };
    this.showFreeDraw(line, settings);
  }

  /**
   * The way of the pointer since the last sample: as few places as it takes,
   * each with how far along the way it is.
   */
  private placesSince(
    last: CanvasPoint,
    pos: CanvasPoint,
    settings: CanvasToolSettings,
    input?: DrawInput
  ): (CanvasPoint & { distance: number })[] {
    const nearest = this.onCanvas(MIN_SAMPLE_DISTANCE);
    // Not the last ones before the pointer, or the line would end at those
    const passed = (input?.passed ?? [])
      .filter(({ dx, dy }) => Math.hypot(dx, dy) >= MIN_SAMPLE_DISTANCE)
      .map(({ dx, dy }) => ({
        x: pos.x + this.onCanvas(dx),
        y: pos.y + this.onCanvas(dy),
      }));

    let from = { x: last.x, y: last.y, distance: 0 };
    const way = [from];
    for (const { x, y } of [...passed, pos]) {
      const step = Math.hypot(x - from.x, y - from.y);
      if (step < nearest) continue;
      from = { x, y, distance: from.distance + step };
      way.push(from);
    }

    const kept = simplifyIndices(
      way.flatMap(({ x, y }) => [x, y]),
      this.strokeTolerance(settings)
    );
    return kept.slice(1).map(i => way[i]);
  }

  /** How far (canvas units) a stored stroke may stray from what was drawn. */
  private strokeTolerance({ strokeWidth }: CanvasToolSettings): number {
    const { share, minPx, maxPx } = STROKE_TOLERANCE;
    const pixels = strokeWidth * this.stageScale() * share;
    return this.onCanvas(Math.min(Math.max(pixels, minPx), maxPx));
  }

  /** Draw the stroke as it will be stored when the pen is lifted now. */
  private showFreeDraw(line: Konva.Line, settings: CanvasToolSettings): void {
    const { points, tension } = this.smoothedStroke(settings);
    if (!settings.pressure) {
      line.points(points);
      return;
    }
    line.points(
      buildInkOutline(points, this.widthFactors, settings.strokeWidth, tension)
    );
    line.closed(true);
    line.fill(settings.stroke);
    line.strokeWidth(0);
    line.strokeEnabled(false);
  }

  /** The samples, evened out, and the tension of the curve through them. */
  private smoothedStroke({ tension: amount }: CanvasToolSettings): {
    points: number[];
    tension: number;
  } {
    const { tension, reach } = strokeSmoothing(amount);
    return {
      points: smoothPath(this.drawingPoints, this.onCanvas(reach)),
      tension,
    };
  }

  /** A pen touches lightly at first and presses harder without moving. */
  private pressDot(settings: CanvasToolSettings, input?: DrawInput): void {
    if (!settings.pressure) return;
    this.dotWidthFactor = Math.max(
      this.dotWidthFactor,
      rawWidthFactor(input?.pressure, input?.pointerType, 0)
    );
  }

  private moveShape(
    pos: { x: number; y: number },
    settings: CanvasToolSettings,
    input?: DrawInput
  ): void {
    const start = this.drawingStartPos;
    if (!start || !this.drawingShape) return;

    const box = CanvasDrawingService.constrainBox(start, pos, input);

    if (settings.shapeType === 'ellipse') {
      const ellipse = this.drawingShape as Konva.Ellipse;
      ellipse.x(box.x + box.width / 2);
      ellipse.y(box.y + box.height / 2);
      ellipse.radiusX(box.width / 2);
      ellipse.radiusY(box.height / 2);
    } else {
      const rect = this.drawingShape as Konva.Rect;
      rect.x(box.x);
      rect.y(box.y);
      rect.width(box.width);
      rect.height(box.height);
    }
  }

  // ── Eraser ────────────────────────────────────────────────────────────

  private startErasing(h: DrawingHandlers, settings: CanvasToolSettings): void {
    const start = h.pointer();
    this.erasure = {
      start,
      last: start,
      isClick: true,
      ids: new Set(),
      outlines: new Map(),
      measureText: browserTextMeasurer(),
    };
    this.wipe(this.erasure, h, settings);
  }

  /** Mark what the eraser has touched since it was last seen. */
  private wipe(
    erasure: Erasure,
    h: DrawingHandlers,
    settings: CanvasToolSettings
  ): void {
    const to = h.pointer();
    if (!to) return;
    const from = erasure.last ?? to;
    erasure.last = to;
    const start = erasure.start ?? to;
    const moved = Math.hypot(to.x - start.x, to.y - start.y);
    if (moved > this.onCanvas(DRAG_MIN_PX)) erasure.isClick = false;

    const wipe = { from, to, radius: settings.eraserSize };
    for (const id of this.touchedIds(erasure, wipe)) {
      erasure.ids.add(id);
      const node = this.canvasRenderer.konvaNodes.get(id);
      node?.opacity(ERASE_PREVIEW_OPACITY);
      node?.getLayer()?.batchDraw();
    }
  }

  /**
   * The objects that a wipe touches with one of their lines. What only lies
   * under it stays, or a stroke could not be erased without the picture that it
   * was drawn on. So does what is hidden by a filled shape, unless that shape
   * is on its way out and shows it.
   */
  private touchedIds(erasure: Erasure, wipe: EraserWipe): string[] {
    const covers: ObjectOutline[] = [];
    const isHidden = (spot: CanvasPoint) =>
      covers.some(cover => isOnArea(spot, cover));

    const ids: string[] = [];
    for (const placed of this.shownObjects()) {
      const { obj, layer } = placed;
      if (erasure.ids.has(obj.id)) continue;
      const outline = this.outlineOf(erasure, obj);
      if (
        CanvasDrawingService.canErase(placed) &&
        wipeTouches(wipe, outline, isHidden)
      ) {
        ids.push(obj.id);
      }
      if (hidesWhatIsBelow(obj, layer)) covers.push(outline);
    }
    return ids;
  }

  private commitErasure(erasure: Erasure): void {
    this.erasure = null;
    const ids = [...erasure.ids];
    if (ids.length === 0 && erasure.isClick) ids.push(...this.clicked(erasure));
    if (ids.length > 0) this.canvasService.removeObjects(ids);
  }

  /**
   * What a click beside all lines erases: the filled shape or picture that is
   * on top there, if it may be.
   */
  private clicked(erasure: Erasure): string[] {
    const { start } = erasure;
    if (!start) return [];
    const top = this.shownObjects().find(({ obj }) =>
      isOnArea(start, this.outlineOf(erasure, obj))
    );
    return top && CanvasDrawingService.canErase(top) ? [top.obj.id] : [];
  }

  /** What the canvas shows, the topmost first. */
  private shownObjects(): PlacedObject[] {
    const { layers = [], objects = [] } =
      this.canvasService.activeConfig() ?? {};
    return layers
      .filter(layer => layer.visible)
      .sort((a, b) => b.order - a.order)
      .flatMap(layer => {
        const shown = objects
          .filter(obj => obj.visible && obj.layerId === layer.id)
          .reverse();
        return [
          ...shown.filter(obj => !isBackgroundImage(obj)),
          ...shown.filter(obj => isBackgroundImage(obj)),
        ].map(obj => ({ obj, layer }));
      });
  }

  private static canErase({ obj, layer }: PlacedObject): boolean {
    return !obj.locked && !layer.locked && !isBackgroundImage(obj);
  }

  private outlineOf(erasure: Erasure, obj: CanvasObject): ObjectOutline {
    let outline = erasure.outlines.get(obj);
    if (!outline) {
      outline = objectOutline(obj, erasure.measureText);
      erasure.outlines.set(obj, outline);
    }
    return outline;
  }

  private restoreErased({ ids }: Erasure): void {
    const config = this.canvasService.activeConfig();
    for (const id of ids) {
      const node = this.canvasRenderer.konvaNodes.get(id);
      if (!node) continue;
      const obj = config?.objects.find(o => o.id === id);
      node.opacity(obj?.opacity ?? 1);
      node.getLayer()?.batchDraw();
    }
  }

  /** How long a number of pixels on the screen is on the canvas. */
  private onCanvas(pixels: number): number {
    return pixels / this.stageScale();
  }

  private stageScale(): number {
    const scale = this.canvasRenderer.stage?.scaleX() ?? 1;
    return Math.abs(scale) > 1e-6 ? Math.abs(scale) : 1;
  }

  // ── Finalize helpers ──────────────────────────────────────────────────

  private finalizeRectSelect(h: DrawingHandlers): boolean {
    const r = this.rectSelectRect!;
    const sel = {
      x: r.x(),
      y: r.y(),
      width: r.width(),
      height: r.height(),
    };
    r.destroy();
    this.rectSelectRect = null;
    this.rectSelectStart = null;

    const longest = Math.max(sel.width, sel.height);
    const dragged = longest > this.onCanvas(RECT_SELECT_MIN_PX);
    if (dragged) h.onRectSelect(sel);
    else h.onClearSelection();
    this.canvasRenderer.selectionLayer?.batchDraw();
    return dragged;
  }

  /** Which places of a freehand stroke are worth storing. */
  private placesToKeep(
    points: number[],
    tension: number,
    settings: CanvasToolSettings
  ): number[] {
    // A tap leaves one place, and a line takes two.
    if (this.widthFactors.length === 1) return [0, 0];
    const tolerance = this.strokeTolerance(settings);
    const geometry = simplifyIndices(points, tolerance);
    if (!settings.pressure) {
      return refineByCurve(points, geometry, tension, tolerance);
    }
    const kept = refineByValue(
      points,
      geometry,
      this.widthFactors,
      Math.min(PRESSURE_TOLERANCE, (2 * tolerance) / settings.strokeWidth)
    );
    return refineByCurve(points, kept, tension, tolerance);
  }

  /**
   * Commit a freehand stroke: thin the samples, round the coordinates and
   * move the points into the object's own space before persisting.
   */
  private finalizeFreeDraw(
    settings: CanvasToolSettings,
    h: DrawingHandlers
  ): boolean {
    const layerId = h.ensureLayer();

    if (layerId) {
      const isDot = this.widthFactors.length === 1;
      if (isDot) this.widthFactors = [this.dotWidthFactor];
      const { points, tension } = this.smoothedStroke(settings);
      const kept = this.placesToKeep(points, tension, settings);
      const simplified = kept.flatMap(i => [points[i * 2], points[i * 2 + 1]]);

      const normalized = normalizeToOrigin(simplified);
      const path: CanvasPath = {
        id: nanoid(),
        layerId,
        type: 'path',
        x: normalized.offsetX,
        y: normalized.offsetY,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        opacity: settings.opacity,
        points: roundCoords(normalized.points, STROKE_PRECISION),
        stroke: settings.stroke,
        strokeWidth: settings.strokeWidth,
        closed: false,
        tension,
      };

      // A line without a length has no ink, unless it is stored as an outline.
      if (settings.pressure || isDot) {
        path.pressures = roundCoords(pickAt(this.widthFactors, kept), 2);
      }

      this.canvasService.addObject(path);
    }

    this.drawingLine?.destroy();
    this.drawingLine = null;
    this.drawingPoints = [];
    this.widthFactors = [];
    this.lastSample = null;
    this.canvasRenderer.previewLayer?.batchDraw();
    return !!layerId;
  }

  private finalizeLineDraw(
    settings: CanvasToolSettings,
    h: DrawingHandlers
  ): boolean {
    let committed = false;
    const points = this.drawingLine!.points();
    const dx = (points[2] ?? 0) - (points[0] ?? 0);
    const dy = (points[3] ?? 0) - (points[1] ?? 0);
    const len = Math.hypot(dx, dy);

    if (len > this.onCanvas(DRAG_MIN_PX)) {
      const layerId = h.ensureLayer();
      if (layerId) {
        committed = true;
        this.canvasService.addObject({
          id: nanoid(),
          layerId,
          type: 'path',
          x: points[0] ?? 0,
          y: points[1] ?? 0,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          visible: true,
          locked: false,
          opacity: settings.opacity,
          points: roundCoords([0, 0, dx, dy], STROKE_PRECISION),
          stroke: settings.stroke,
          strokeWidth: settings.strokeWidth,
          closed: false,
          tension: 0,
        });
      }
    }
    this.drawingLine?.destroy();
    this.drawingLine = null;
    this.drawingStartPos = null;
    this.canvasRenderer.previewLayer?.batchDraw();
    return committed;
  }

  private finalizeLineShapeDraw(
    settings: CanvasToolSettings,
    h: DrawingHandlers
  ): boolean {
    let committed = false;
    const points = this.drawingLine!.points();
    const dx = (points[2] ?? 0) - (points[0] ?? 0);
    const dy = (points[3] ?? 0) - (points[1] ?? 0);
    const len = Math.hypot(dx, dy);

    if (len > this.onCanvas(DRAG_MIN_PX)) {
      const layerId = h.ensureLayer();
      if (layerId) {
        committed = true;
        this.canvasService.addObject({
          id: nanoid(),
          layerId,
          type: 'shape',
          x: points[0] ?? 0,
          y: points[1] ?? 0,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          visible: true,
          locked: false,
          opacity: settings.opacity,
          shapeType: settings.shapeType,
          width: len,
          height: 0,
          points: roundCoords([0, 0, dx, dy], STROKE_PRECISION),
          stroke: settings.stroke,
          strokeWidth: settings.strokeWidth,
          fill: settings.stroke,
        });
      }
    }
    this.drawingLine?.destroy();
    this.drawingLine = null;
    this.drawingStartPos = null;
    this.canvasRenderer.previewLayer?.batchDraw();
    return committed;
  }

  private finalizeRectShapeDraw(
    settings: CanvasToolSettings,
    h: DrawingHandlers
  ): boolean {
    let committed = false;
    // Stored as it was drawn: a rectangle by its corner, an ellipse by its
    // centre.
    const shape = this.drawingShape as Konva.Rect | Konva.Ellipse;
    // At least a pixel each way, or a flat bar could not be pulled larger.
    const pixel = this.onCanvas(1);
    const width = Math.max(shape.width(), pixel);
    const height = Math.max(shape.height(), pixel);

    if (Math.max(width, height) > this.onCanvas(DRAG_MIN_PX)) {
      const layerId = h.ensureLayer();
      if (layerId) {
        committed = true;
        this.canvasService.addObject({
          id: nanoid(),
          layerId,
          type: 'shape',
          x: shape.x(),
          y: shape.y(),
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          visible: true,
          locked: false,
          opacity: settings.opacity,
          shapeType: settings.shapeType,
          width,
          height,
          stroke: settings.stroke,
          strokeWidth: settings.strokeWidth,
          fill: settings.fillEnabled ? settings.fill : undefined,
        });
      }
    }
    shape.destroy();
    this.drawingShape = null;
    this.drawingStartPos = null;
    this.canvasRenderer.previewLayer?.batchDraw();
    return committed;
  }
}
