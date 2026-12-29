import { TestBed } from '@angular/core/testing';
import type Konva from 'konva';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  CanvasStageEventsService,
  type StageEventCallbacks,
} from './canvas-stage-events.service';
import { CanvasZoomService } from './canvas-zoom.service';

/** Minimal wheel event stub. */
function wheelEvent(overrides: Partial<WheelEvent> = {}) {
  return {
    evt: {
      preventDefault: vi.fn(),
      deltaX: 0,
      deltaY: 0,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      ...overrides,
    },
  };
}

/** Minimal pointer event stub. */
function pointerEvent(overrides: Partial<PointerEvent> = {}) {
  return {
    evt: {
      pointerId: 1,
      pointerType: 'mouse',
      pressure: 0.5,
      shiftKey: false,
      altKey: false,
      ...overrides,
    },
  };
}

/** A window-level pointer event carrying an id, which jsdom's Event lacks. */
function windowPointerEvent(type: string, pointerId: number): Event {
  return Object.assign(new Event(type), { pointerId });
}

/** A touch event of the browser, for fingers that are all on the canvas. */
function touchEvent(type: string, ...fingers: [number, number][]): Event {
  const touches = fingers.map(([clientX, clientY], identifier) => ({
    identifier,
    clientX,
    clientY,
  }));
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    touches,
    targetTouches: touches,
    changedTouches: touches,
  });
}

describe('CanvasStageEventsService', () => {
  let service: CanvasStageEventsService;
  let zoom: { zoomToPoint: ReturnType<typeof vi.fn> };
  let callbacks: StageEventCallbacks;
  let container: HTMLDivElement;
  /** Konva's own element, which has its listeners and gets the events first. */
  let content: HTMLElement;
  let position: { x: number; y: number };
  let stage: {
    on: ReturnType<typeof vi.fn>;
    getPointerPosition: ReturnType<typeof vi.fn>;
    container: () => HTMLDivElement;
    position: (p?: { x: number; y: number }) => { x: number; y: number };
    x: () => number;
    y: () => number;
    batchDraw: ReturnType<typeof vi.fn>;
  };
  let handlers: Record<string, (e?: unknown) => void>;

  /** Fire the Konva handler registered for `event`. */
  function fire(event: string, payload?: unknown): void {
    handlers[event]?.(payload);
  }

  function attach(): void {
    service.attach(stage as unknown as Konva.Stage, callbacks);
  }

  beforeEach(() => {
    zoom = { zoomToPoint: vi.fn(() => 1.5) };
    callbacks = {
      onZoomChange: vi.fn(),
      onStageClick: vi.fn(),
      onDrawStart: vi.fn(),
      onDrawMove: vi.fn(),
      onDrawEnd: vi.fn(),
      onDrawCancel: vi.fn(),
      onPointerFrame: vi.fn(),
      onLongPress: vi.fn(),
    };

    container = document.createElement('div');
    content = document.createElement('canvas');
    container.append(content);
    document.body.append(container);
    position = { x: 0, y: 0 };

    handlers = {};
    stage = {
      on: vi.fn((events: string, fn: (e?: unknown) => void) => {
        for (const ev of events.split(' ')) handlers[ev] = fn;
      }),
      getPointerPosition: vi.fn(() => ({ x: 10, y: 20 })),
      container: () => container,
      position: (p?: { x: number; y: number }) => {
        if (p) position = p;
        return position;
      },
      x: () => position.x,
      y: () => position.y,
      batchDraw: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        CanvasStageEventsService,
        { provide: CanvasZoomService, useValue: zoom },
      ],
    });
    service = TestBed.inject(CanvasStageEventsService);
    attach();
  });

  afterEach(() => {
    service.detach();
    container.remove();
  });

  // ── Wheel ──────────────────────────────────────────────────────────────

  describe('wheel', () => {
    it('pans on a plain wheel instead of zooming', () => {
      fire('wheel', wheelEvent({ deltaY: 120 }));

      expect(zoom.zoomToPoint).not.toHaveBeenCalled();
      expect(position.y).toBe(-120);
    });

    it('pans horizontally from a trackpad deltaX', () => {
      fire('wheel', wheelEvent({ deltaX: 40 }));
      expect(position.x).toBe(-40);
    });

    it('maps shift + wheel to horizontal panning', () => {
      fire('wheel', wheelEvent({ deltaY: 60, shiftKey: true }));
      expect(position.x).toBe(-60);
      expect(position.y).toBe(0);
    });

    it('zooms in on ctrl + wheel up', () => {
      fire('wheel', wheelEvent({ deltaY: -1, ctrlKey: true }));

      expect(zoom.zoomToPoint).toHaveBeenCalledWith(
        { x: 10, y: 20 },
        CanvasZoomService.ZOOM_STEP
      );
      expect(callbacks.onZoomChange).toHaveBeenCalledWith(1.5);
    });

    it('zooms out on meta + wheel down', () => {
      fire('wheel', wheelEvent({ deltaY: 1, metaKey: true }));

      expect(zoom.zoomToPoint).toHaveBeenCalledWith(
        { x: 10, y: 20 },
        1 / CanvasZoomService.ZOOM_STEP
      );
    });

    it('ignores a zoom gesture with no pointer position', () => {
      stage.getPointerPosition.mockReturnValue(null);
      fire('wheel', wheelEvent({ deltaY: -1, ctrlKey: true }));
      expect(zoom.zoomToPoint).not.toHaveBeenCalled();
    });
  });

  // ── Clicks ─────────────────────────────────────────────────────────────

  it('forwards a click on empty stage to onStageClick', () => {
    fire('click', { target: stage });
    expect(callbacks.onStageClick).toHaveBeenCalled();
  });

  it('does not call onStageClick when clicking a node', () => {
    fire('click', { target: { not: 'stage' } });
    expect(callbacks.onStageClick).not.toHaveBeenCalled();
  });

  it.each([1, 2])('neither clicks nor draws with button %i', button => {
    fire('click', { target: stage, evt: { button } });
    fire('pointerdown', pointerEvent({ button }));
    fire('pointermove', pointerEvent());

    expect(callbacks.onStageClick).not.toHaveBeenCalled();
    expect(callbacks.onDrawStart).not.toHaveBeenCalled();
    expect(callbacks.onDrawMove).not.toHaveBeenCalled();
  });

  describe('tap', () => {
    function tap(target: unknown = stage) {
      const evt = new Event('touchend', { cancelable: true });
      fire('tap', { type: 'tap', target, evt });
      return evt;
    }

    function focused(parent: Element): HTMLInputElement {
      const field = parent.appendChild(document.createElement('input'));
      field.focus();
      return field;
    }

    it('counts once: the browser sends no click after it', () => {
      expect(tap().defaultPrevented).toBe(true);
      expect(callbacks.onStageClick).toHaveBeenCalledTimes(1);
    });

    it('leaves a click with the mouse to the browser', () => {
      const evt = new Event('mouseup', { cancelable: true });
      fire('click', { type: 'click', target: stage, evt });

      expect(evt.defaultPrevented).toBe(false);
      expect(callbacks.onStageClick).toHaveBeenCalledTimes(1);
    });

    it('takes the focus from a field, on an object too', () => {
      const field = focused(document.body);
      tap({ not: 'stage' });

      expect(document.activeElement).not.toBe(field);
      expect(callbacks.onStageClick).not.toHaveBeenCalled();
      field.remove();
    });

    it('leaves the focus in an open menu', () => {
      const overlay = document.createElement('div');
      overlay.className = 'cdk-overlay-container';
      document.body.append(overlay);
      const item = focused(overlay);
      tap();

      expect(document.activeElement).toBe(item);
      overlay.remove();
    });
  });

  // ── Pointer stream ─────────────────────────────────────────────────────

  describe('pointer stream', () => {
    it('starts, moves and ends a gesture', () => {
      fire('pointerdown', pointerEvent());
      fire('pointermove', pointerEvent());
      fire('pointerup', pointerEvent());

      expect(callbacks.onDrawStart).toHaveBeenCalled();
      expect(callbacks.onDrawMove).toHaveBeenCalled();
      expect(callbacks.onDrawEnd).toHaveBeenCalled();
    });

    it('ignores moves before the gesture starts', () => {
      fire('pointermove', pointerEvent());
      expect(callbacks.onDrawMove).not.toHaveBeenCalled();
    });

    it('passes stylus pressure and modifiers through', () => {
      fire(
        'pointerdown',
        pointerEvent({ pointerType: 'pen', pressure: 0.8, shiftKey: true })
      );

      expect(callbacks.onDrawStart).toHaveBeenCalledWith({
        pressure: 0.8,
        pointerType: 'pen',
        shiftKey: true,
        altKey: false,
      });
    });

    it('passes on where the pointer was between two events', () => {
      const between = [
        { clientX: 90, clientY: 45 },
        { clientX: 96, clientY: 52 },
        { clientX: 100, clientY: 50 },
      ] as PointerEvent[];
      fire('pointerdown', pointerEvent());
      fire(
        'pointermove',
        pointerEvent({
          clientX: 100,
          clientY: 50,
          getCoalescedEvents: () => between,
        })
      );
      const passed = [
        { dx: -10, dy: -5 },
        { dx: -4, dy: 2 },
        { dx: 0, dy: 0 },
      ];
      expect(callbacks.onDrawMove).toHaveBeenLastCalledWith(
        expect.objectContaining({ passed })
      );

      // Not every browser keeps them
      fire('pointermove', pointerEvent({ clientX: 120, clientY: 50 }));
      const [input] = vi.mocked(callbacks.onDrawMove).mock.lastCall ?? [];
      expect(input?.passed).toBeUndefined();
    });

    it('finishes a stroke released outside the canvas', () => {
      fire('pointerdown', pointerEvent());
      window.dispatchEvent(new Event('pointerup'));

      expect(callbacks.onDrawEnd).toHaveBeenCalledTimes(1);
    });

    it('does not double-finish when released over the canvas', () => {
      fire('pointerdown', pointerEvent());
      fire('pointerup', pointerEvent());
      window.dispatchEvent(new Event('pointerup'));

      expect(callbacks.onDrawEnd).toHaveBeenCalledTimes(1);
    });

    it('cancels the gesture when the pointer is cancelled', () => {
      fire('pointerdown', pointerEvent());
      window.dispatchEvent(new Event('pointercancel'));

      expect(callbacks.onDrawCancel).toHaveBeenCalled();
      expect(callbacks.onDrawEnd).not.toHaveBeenCalled();
    });

    it('cancels the gesture when the window loses focus', () => {
      fire('pointerdown', pointerEvent());
      window.dispatchEvent(new Event('blur'));

      expect(callbacks.onDrawCancel).toHaveBeenCalled();
    });

    it('ignores a stray cancel with no gesture in flight', () => {
      window.dispatchEvent(new Event('pointercancel'));
      expect(callbacks.onDrawCancel).not.toHaveBeenCalled();
    });
  });

  // ── Palm rejection ─────────────────────────────────────────────────────

  describe('palm rejection', () => {
    it('ignores touch input shortly after stylus input', () => {
      fire('pointerdown', pointerEvent({ pointerType: 'pen' }));
      fire('pointerup', pointerEvent({ pointerType: 'pen' }));
      vi.mocked(callbacks.onDrawStart).mockClear();

      fire('pointerdown', pointerEvent({ pointerType: 'touch' }));
      expect(callbacks.onDrawStart).not.toHaveBeenCalled();
    });

    it('accepts touch input when no stylus has been used', () => {
      fire('pointerdown', pointerEvent({ pointerType: 'touch' }));
      expect(callbacks.onDrawStart).toHaveBeenCalled();
    });

    it('a rejected palm release does not end the stylus stroke', () => {
      fire('pointerdown', pointerEvent({ pointerType: 'pen', pointerId: 1 }));
      // The palm is rejected on the way down but still reports a release.
      fire('pointerdown', pointerEvent({ pointerType: 'touch', pointerId: 2 }));
      window.dispatchEvent(windowPointerEvent('pointerup', 2));

      expect(callbacks.onDrawEnd).not.toHaveBeenCalled();

      // The stylus keeps drawing, and its own release still commits.
      fire('pointermove', pointerEvent({ pointerType: 'pen', pointerId: 1 }));
      expect(callbacks.onDrawMove).toHaveBeenCalled();

      fire('pointerup', pointerEvent({ pointerType: 'pen', pointerId: 1 }));
      expect(callbacks.onDrawEnd).toHaveBeenCalledTimes(1);
    });

    it('a cancel from another pointer does not abandon the stroke', () => {
      fire('pointerdown', pointerEvent({ pointerType: 'pen', pointerId: 1 }));
      window.dispatchEvent(windowPointerEvent('pointercancel', 7));

      expect(callbacks.onDrawCancel).not.toHaveBeenCalled();
    });
  });

  // ── Two fingers ────────────────────────────────────────────────────────

  describe('two fingers', () => {
    /** Send a touch event, and say whether it reached Konva. */
    function send(type: string, ...fingers: [number, number][]): boolean {
      const konva = vi.fn();
      content.addEventListener(type, konva);
      content.dispatchEvent(touchEvent(type, ...fingers));
      content.removeEventListener(type, konva);
      return konva.mock.calls.length > 0;
    }

    it('leaves a single finger to Konva', () => {
      expect(send('touchstart', [0, 0])).toBe(true);
      expect(send('touchmove', [50, 0])).toBe(true);
      expect(send('touchend')).toBe(true);
      expect(zoom.zoomToPoint).not.toHaveBeenCalled();
    });

    it('zooms by the distance, from the second frame on', () => {
      send('touchstart', [0, 0], [100, 0]);
      send('touchmove', [0, 0], [100, 0]);
      expect(zoom.zoomToPoint).not.toHaveBeenCalled();

      send('touchmove', [0, 0], [200, 0]);
      expect(zoom.zoomToPoint).toHaveBeenCalledWith({ x: 100, y: 0 }, 2);
      expect(callbacks.onZoomChange).toHaveBeenCalledWith(1.5);
    });

    it('pans by the movement of the gesture midpoint', () => {
      send('touchstart', [0, 0], [100, 0]);
      send('touchmove', [0, 0], [100, 0]);
      send('touchmove', [20, 10], [120, 10]);

      expect(position).toEqual({ x: 20, y: 10 });
    });

    it('starts a fresh gesture after the fingers lift', () => {
      send('touchstart', [0, 0], [100, 0]);
      send('touchmove', [0, 0], [100, 0]);
      send('touchend');
      send('touchstart', [0, 0], [100, 0]);
      send('touchmove', [0, 0], [200, 0]);

      expect(zoom.zoomToPoint).not.toHaveBeenCalled();
    });

    it('ends what the first finger began, here and in Konva', () => {
      const cancelled: { changedTouches: { identifier: number }[] }[] = [];
      content.addEventListener('touchcancel', event =>
        cancelled.push(event as unknown as (typeof cancelled)[number])
      );
      fire('pointerdown', pointerEvent({ pointerType: 'touch' }));
      send('touchstart', [0, 0]);
      expect(cancelled).toHaveLength(0);

      expect(send('touchstart', [0, 0], [100, 0])).toBe(false);

      expect(callbacks.onDrawCancel).toHaveBeenCalledTimes(1);
      expect(cancelled).toHaveLength(1);
      expect(cancelled[0].changedTouches.map(t => t.identifier)).toEqual([
        0, 1,
      ]);
    });

    it('keeps the finger that is left from dragging anything', () => {
      send('touchstart', [0, 0], [100, 0]);
      send('touchmove', [0, 0], [100, 0]);
      send('touchend', [0, 0]);

      expect(send('touchmove', [300, 0])).toBe(false);
      expect(zoom.zoomToPoint).not.toHaveBeenCalled();
      expect(position).toEqual({ x: 0, y: 0 });

      send('touchend');
      send('touchstart', [0, 0]);
      expect(send('touchmove', [50, 0])).toBe(true);
    });

    it('lets the pen go on beside a resting palm', () => {
      fire('pointerdown', pointerEvent({ pointerType: 'pen' }));
      expect(send('touchstart', [0, 0], [100, 0])).toBe(true);

      expect(callbacks.onDrawCancel).not.toHaveBeenCalled();
    });

    it('zooms without being lifted once the pen has been put away', () => {
      vi.useFakeTimers();
      onTestFinished(() => void vi.useRealTimers());
      fire('pointerdown', pointerEvent({ pointerType: 'pen' }));
      vi.advanceTimersByTime(2000);
      // The pen rests, but it is still down.
      send('touchstart', [0, 0], [100, 0]);
      expect(send('touchmove', [0, 0], [150, 0])).toBe(true);

      fire('pointerup', pointerEvent({ pointerType: 'pen' }));
      vi.advanceTimersByTime(1201);
      expect(send('touchmove', [0, 0], [100, 0])).toBe(false);
      send('touchmove', [0, 0], [200, 0]);
      expect(zoom.zoomToPoint).toHaveBeenCalledExactlyOnceWith(
        { x: 100, y: 0 },
        2
      );
    });

    it('is not listened to after detach', () => {
      service.detach();
      expect(send('touchstart', [0, 0], [100, 0])).toBe(true);
    });
  });

  // ── Brush cursor tracking ──────────────────────────────────────────────

  describe('long press', () => {
    const touch = (type: string, ...fingers: [number, number][]) =>
      content.dispatchEvent(touchEvent(type, ...fingers));

    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('is a finger that rests, and may tremble', () => {
      touch('touchstart', [40, 50]);
      touch('touchmove', [43, 54]);
      vi.advanceTimersByTime(499);
      expect(callbacks.onLongPress).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(callbacks.onLongPress).toHaveBeenCalledExactlyOnceWith(40, 50);
    });

    it.each<[string, () => void]>([
      ['moves', () => touch('touchmove', [60, 50])],
      ['is lifted', () => touch('touchend')],
      ['is taken away by the system', () => touch('touchcancel')],
      ['gets company', () => touch('touchstart', [40, 50], [90, 50])],
      ['has opened the menu in the browser', () => touch('contextmenu')],
      [
        'was on a window that is left',
        () => window.dispatchEvent(new Event('blur')),
      ],
      ['was on a canvas that is closed', () => service.detach()],
    ])('is over when the finger %s', (_what, happen) => {
      touch('touchstart', [40, 50]);
      vi.advanceTimersByTime(300);
      happen();
      vi.advanceTimersByTime(600);
      expect(callbacks.onLongPress).not.toHaveBeenCalled();
    });

    it('is no palm that rests beside the pen', () => {
      fire('pointerdown', pointerEvent({ pointerType: 'pen' }));
      touch('touchstart', [40, 50]);
      vi.advanceTimersByTime(600);
      expect(callbacks.onLongPress).not.toHaveBeenCalled();
    });
  });

  describe('pointer frames', () => {
    it('reports container-relative pointer positions', () => {
      container.dispatchEvent(
        new MouseEvent('pointermove', { clientX: 30, clientY: 40 })
      );
      expect(callbacks.onPointerFrame).toHaveBeenCalledWith({ x: 30, y: 40 });
    });

    it('clears the position when the pointer leaves', () => {
      container.dispatchEvent(new MouseEvent('pointerleave'));
      expect(callbacks.onPointerFrame).toHaveBeenCalledWith(null);
    });
  });

  // ── Lifecycle ──────────────────────────────────────────────────────────

  describe('detach', () => {
    it('stops listening to window events', () => {
      fire('pointerdown', pointerEvent());
      service.detach();
      window.dispatchEvent(new Event('pointerup'));

      expect(callbacks.onDrawEnd).not.toHaveBeenCalled();
    });

    it('re-attaching does not double-fire', () => {
      attach();
      fire('pointerdown', pointerEvent());
      window.dispatchEvent(new Event('pointerup'));

      expect(callbacks.onDrawEnd).toHaveBeenCalledTimes(1);
    });
  });
});
