import { DestroyRef, inject, Injectable } from '@angular/core';
import type { DrawInput } from '@services/canvas/canvas-drawing.service';
import { CanvasZoomService } from '@services/canvas/canvas-zoom.service';
import { wheelZoomFactor } from '@utils/wheel-zoom';
import type Konva from 'konva';

import { isMiddleOrRightButton } from '../../pages/project/tabs/canvas/canvas-utils';

/** Callbacks invoked by the stage event service. */
export interface StageEventCallbacks {
  /** Called after a wheel-zoom or pinch with the new scale. */
  onZoomChange: (scale: number) => void;
  /** Called when the user clicks empty stage space, with the left button. */
  onStageClick: (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => void;
  /** Called on pointer-down over the stage. */
  onDrawStart: (input: DrawInput) => void;
  /** Called while the pointer moves with a button held. */
  onDrawMove: (input: DrawInput) => void;
  /** Called when the pointer is released — anywhere, not just over the stage. */
  onDrawEnd: () => void;
  /** Called when the gesture is abandoned (pointer cancel, blur, pinch). */
  onDrawCancel: () => void;
  /**
   * Called on every pointer move over the container, whether or not a button
   * is held, so the host can position a brush cursor. `null` on pointer-out.
   */
  onPointerFrame?: (position: { x: number; y: number } | null) => void;
  /** Called when one finger rests on the canvas, with its place on the page. */
  onLongPress?: (clientX: number, clientY: number) => void;
}

/** Ignore touch input for this long after the stylus was last used. */
const PEN_GRACE_MS = 1200;

/** How long a finger rests before that is a long press. */
const LONG_PRESS_MS = 500;

/** How far a resting finger may still wander, in px. */
const LONG_PRESS_SLOP_PX = 8;

/** Wheel deltas are scaled down to a comfortable pan speed. */
const WHEEL_PAN_FACTOR = 1;

/**
 * Component-scoped service that wires Konva stage event listeners
 * (wheel zoom and pan, pinch, long press, click-to-deselect, drawing pointer
 * events) to the supplied callbacks. Keeps stage event boilerplate out of the
 * canvas tab component. Its template must not listen to a movement of the
 * pointer: Angular then checks all of the tab a hundred times a second.
 *
 * Pointer events are used rather than separate mouse and touch handlers, so a
 * stylus reports real pressure and tilt, and the drawing tools get one
 * consistent stream from every input device.
 */
@Injectable()
export class CanvasStageEventsService {
  private readonly canvasZoom = inject(CanvasZoomService);
  private readonly destroyRef = inject(DestroyRef);

  /** Torn down and re-registered on every {@link attach}. */
  private detachWindowListeners: (() => void) | null = null;
  private detachTouchListeners: (() => void) | null = null;

  /** Whether a pointer gesture that started on the stage is still active. */
  private pointerActive = false;

  /**
   * Pointer id of the gesture in flight. A palm resting on the screen is
   * rejected on the way down, but it still produces a release — without this
   * that release would commit the stylus stroke mid-draw and every later
   * stylus move would be dropped.
   */
  private activePointerId: number | null = null;

  /** Whether that gesture is one of a stylus, which may rest for a while. */
  private penIsDown = false;

  /** Timestamp of the last stylus event, used for palm rejection. */
  private lastPenAt = 0;

  /**
   * Two fingers are, or were a moment ago, on the canvas. Stays on until the
   * first finger of the next gesture touches it.
   */
  private navigating = false;

  /** The finger that may turn out to rest on the canvas. */
  private resting: {
    timer: ReturnType<typeof setTimeout>;
    clientX: number;
    clientY: number;
  } | null = null;

  /** Two-finger gesture state. */
  private pinchDistance: number | null = null;
  private pinchCenter: { x: number; y: number } | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => this.detach());
  }

  /** Remove the DOM listeners registered by a previous attach. */
  detach(): void {
    this.detachWindowListeners?.();
    this.detachWindowListeners = null;
    this.detachTouchListeners?.();
    this.detachTouchListeners = null;
    this.endGesture();
    this.navigating = false;
    this.endPinch();
    this.endRest();
  }

  /** Attach all stage listeners. Safe to call once per stage. */
  attach(stage: Konva.Stage, callbacks: StageEventCallbacks): void {
    this.detach();

    stage.on('wheel', e => this.handleWheel(e, stage, callbacks));

    stage.on('click tap', e => {
      if (e.type === 'tap') {
        CanvasStageEventsService.finishTap(e.evt as TouchEvent);
      }
      if (e.target === stage && !isMiddleOrRightButton(e)) {
        callbacks.onStageClick(
          e as Konva.KonvaEventObject<MouseEvent | TouchEvent>
        );
      }
    });

    stage.on('pointerdown', e => {
      if (this.shouldIgnore(e.evt) || isMiddleOrRightButton(e)) return;
      this.pointerActive = true;
      this.activePointerId = e.evt.pointerId;
      this.penIsDown = e.evt.pointerType === 'pen';
      callbacks.onDrawStart(CanvasStageEventsService.toInput(e.evt));
    });

    stage.on('pointermove', e => {
      if (this.shouldIgnore(e.evt)) return;
      if (!this.isActivePointer(e.evt)) return;
      callbacks.onDrawMove(CanvasStageEventsService.toInput(e.evt));
    });

    stage.on('pointerup', e => {
      if (!this.isActivePointer(e.evt)) return;
      this.endGesture();
      callbacks.onDrawEnd();
    });

    this.attachTouchListeners(stage, callbacks);
    this.attachWindowListeners(stage, callbacks);
  }

  /**
   * After a tap the browser also sends the mouse events of a click. They would
   * do everything a second time, or close the window that the tap has opened.
   * What is still wanted of them: a press takes the focus from the field that
   * was typed in, or from the row of the project tree that was tapped before.
   */
  private static finishTap(evt: TouchEvent): void {
    if (evt.cancelable) evt.preventDefault();
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement)) return;
    // Lifting the finger that opened the canvas menu is a tap as well.
    if (!focused.closest('.cdk-overlay-container')) focused.blur();
  }

  /**
   * A long press, and with every tool pinch to zoom and two-finger pan. From
   * the second finger until all are lifted nothing reaches Konva: it would drag
   * what lies under the fingers, and report a tap for each one.
   */
  private attachTouchListeners(
    stage: Konva.Stage,
    callbacks: StageEventCallbacks
  ): void {
    const container = stage.container();

    // A palm beside the pen isn't a second finger.
    const startNavigating = (evt: TouchEvent) => {
      if (evt.targetTouches.length < 2 || this.isPenInUse()) return;
      this.navigating = true;
      this.abandonGesture(callbacks);
      CanvasStageEventsService.cancelTouches(evt);
    };

    const onTouchStart = (evt: TouchEvent) => {
      this.awaitLongPress(evt, callbacks);
      this.navigating = false;
      startNavigating(evt);
      if (this.navigating) evt.stopPropagation();
    };

    const onTouchMove = (evt: TouchEvent) => {
      this.endRestWhenMoved(evt);
      // The pen may have been put away since the fingers touched the canvas.
      if (!this.navigating) startNavigating(evt);
      if (!this.navigating) return;
      evt.stopPropagation();
      if (evt.targetTouches.length < 2) return;
      evt.preventDefault();
      this.pinch(evt.targetTouches, stage, callbacks);
    };

    const onTouchEnd = () => {
      this.endPinch();
      this.endRest();
    };

    const onContextMenu = () => this.endRest();

    container.addEventListener('touchstart', onTouchStart, true);
    container.addEventListener('touchmove', onTouchMove, true);
    container.addEventListener('touchend', onTouchEnd, true);
    container.addEventListener('touchcancel', onTouchEnd, true);
    // Android asks for the menu by itself then.
    container.addEventListener('contextmenu', onContextMenu, true);

    this.detachTouchListeners = () => {
      container.removeEventListener('touchstart', onTouchStart, true);
      container.removeEventListener('touchmove', onTouchMove, true);
      container.removeEventListener('touchend', onTouchEnd, true);
      container.removeEventListener('touchcancel', onTouchEnd, true);
      container.removeEventListener('contextmenu', onContextMenu, true);
    };
  }

  /** Touch has no right-click: a finger that rests on the canvas is one. */
  private awaitLongPress(
    evt: TouchEvent,
    callbacks: StageEventCallbacks
  ): void {
    this.endRest();
    if (evt.targetTouches.length !== 1 || this.isPenInUse()) return;
    const { clientX, clientY } = evt.targetTouches[0];
    const timer = setTimeout(() => {
      this.resting = null;
      callbacks.onLongPress?.(clientX, clientY);
    }, LONG_PRESS_MS);
    this.resting = { timer, clientX, clientY };
  }

  /** A finger that moves is dragging something, or pans. */
  private endRestWhenMoved({ targetTouches }: TouchEvent): void {
    if (!this.resting) return;
    const { clientX, clientY } = targetTouches[0];
    const moved = Math.hypot(
      clientX - this.resting.clientX,
      clientY - this.resting.clientY
    );
    if (moved > LONG_PRESS_SLOP_PX) this.endRest();
  }

  private endRest(): void {
    clearTimeout(this.resting?.timer);
    this.resting = null;
  }

  /**
   * Tell Konva that the system has taken these fingers away, so that it ends a
   * drag or resize that one of them has begun, and doesn't wait for a tap.
   */
  private static cancelTouches(evt: TouchEvent): void {
    evt.target?.dispatchEvent(
      Object.assign(new Event('touchcancel', { bubbles: true }), {
        touches: [],
        targetTouches: [],
        changedTouches: Array.from(evt.targetTouches),
      })
    );
  }

  /**
   * A gesture that ends off-canvas must still finish the stroke — without
   * this, releasing the button past the edge of the canvas left the stroke
   * hanging and the next press continued it.
   */
  private attachWindowListeners(
    stage: Konva.Stage,
    callbacks: StageEventCallbacks
  ): void {
    const container = stage.container();

    const onWindowPointerUp = (evt: PointerEvent) => {
      if (!this.isActivePointer(evt)) return;
      this.endGesture();
      callbacks.onDrawEnd();
    };

    const onPointerCancel = (evt: PointerEvent) => {
      if (!this.isActivePointer(evt)) return;
      this.endGesture();
      callbacks.onDrawCancel();
    };

    // Losing the window entirely abandons whatever was in flight.
    const onAbort = () => {
      this.endPinch();
      this.endRest();
      this.abandonGesture(callbacks);
    };

    const onContainerMove = (evt: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      callbacks.onPointerFrame?.({
        x: evt.clientX - rect.left,
        y: evt.clientY - rect.top,
      });
    };

    const onContainerLeave = () => callbacks.onPointerFrame?.(null);

    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('blur', onAbort);
    container.addEventListener('pointermove', onContainerMove);
    container.addEventListener('pointerleave', onContainerLeave);

    this.detachWindowListeners = () => {
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('blur', onAbort);
      container.removeEventListener('pointermove', onContainerMove);
      container.removeEventListener('pointerleave', onContainerLeave);
    };
  }

  /**
   * Wheel behaviour follows the convention every canvas tool shares: the
   * wheel (or a two-finger trackpad scroll) pans, and Ctrl/⌘ + wheel — which
   * is also what a trackpad pinch reports — zooms around the cursor.
   */
  private handleWheel(
    e: Konva.KonvaEventObject<WheelEvent>,
    stage: Konva.Stage,
    callbacks: StageEventCallbacks
  ): void {
    e.evt.preventDefault();

    if (e.evt.ctrlKey || e.evt.metaKey) {
      const pointer = stage.getPointerPosition();
      if (!pointer) return;
      const newScale = this.canvasZoom.zoomToPoint(
        pointer,
        wheelZoomFactor(e.evt, CanvasZoomService.ZOOM_STEP)
      );
      if (newScale !== null) callbacks.onZoomChange(newScale);
      return;
    }

    const deltaX = e.evt.shiftKey ? e.evt.deltaY : e.evt.deltaX;
    const deltaY = e.evt.shiftKey ? 0 : e.evt.deltaY;
    stage.position({
      x: stage.x() - deltaX * WHEEL_PAN_FACTOR,
      y: stage.y() - deltaY * WHEEL_PAN_FACTOR,
    });
    stage.batchDraw();
  }

  /** Pinch to zoom plus two-finger pan, anchored on the gesture midpoint. */
  private pinch(
    touches: TouchList,
    stage: Konva.Stage,
    callbacks: StageEventCallbacks
  ): void {
    const rect = stage.container().getBoundingClientRect();
    const p1 = {
      x: touches[0].clientX - rect.left,
      y: touches[0].clientY - rect.top,
    };
    const p2 = {
      x: touches[1].clientX - rect.left,
      y: touches[1].clientY - rect.top,
    };
    const distance = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const center = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };

    const previousDistance = this.pinchDistance;
    const previousCenter = this.pinchCenter;
    this.pinchDistance = distance;
    this.pinchCenter = center;

    if (previousDistance === null || previousCenter === null) return;
    if (previousDistance <= 0) return;

    const newScale = this.canvasZoom.zoomToPoint(
      center,
      distance / previousDistance
    );

    stage.position({
      x: stage.x() + (center.x - previousCenter.x),
      y: stage.y() + (center.y - previousCenter.y),
    });
    stage.batchDraw();

    if (newScale !== null) callbacks.onZoomChange(newScale);
  }

  /**
   * Whether an event belongs to the gesture in flight. Releases from any other
   * pointer — a resting palm, a second finger — are not ours to act on.
   */
  private isActivePointer(evt: PointerEvent | undefined): boolean {
    if (!this.pointerActive) return false;
    if (this.activePointerId === null) return true;
    return (
      evt?.pointerId === undefined || evt.pointerId === this.activePointerId
    );
  }

  private endGesture(): void {
    this.pointerActive = false;
    this.penIsDown = false;
    this.activePointerId = null;
  }

  /** Drop what the pointer has begun, if anything. */
  private abandonGesture(callbacks: StageEventCallbacks): void {
    if (!this.pointerActive) return;
    this.endGesture();
    callbacks.onDrawCancel();
  }

  private endPinch(): void {
    this.pinchDistance = null;
    this.pinchCenter = null;
  }

  /**
   * Palm rejection: while a stylus is in use, resting a hand on the screen
   * would otherwise start a second stroke.
   */
  private shouldIgnore(evt: PointerEvent): boolean {
    if (evt.pointerType === 'pen') {
      this.lastPenAt = Date.now();
      return false;
    }
    return evt.pointerType === 'touch' && this.isPenInUse();
  }

  private isPenInUse(): boolean {
    return this.penIsDown || Date.now() - this.lastPenAt < PEN_GRACE_MS;
  }

  /** Reduce a pointer event to the bits the drawing tools need. */
  static toInput(evt: PointerEvent | undefined): DrawInput {
    return {
      pressure: evt?.pressure,
      pointerType: evt?.pointerType,
      shiftKey: evt?.shiftKey,
      altKey: evt?.altKey,
      // Older browsers don't have it, and none has it on a page without HTTPS.
      passed: evt?.getCoalescedEvents?.().map(({ clientX, clientY }) => ({
        dx: clientX - evt.clientX,
        dy: clientY - evt.clientY,
      })),
    };
  }
}
