import { vi } from 'vitest';

import { touchEvent } from './touch-event';

/** A finger or a mouse at this height of a page that isn't scrolled. */
const at = (y: number) => ({ clientX: 50, clientY: y, pageX: 50, pageY: y });

/** Whether the CDK has picked something up. */
const isLifted = () => document.querySelector('.cdk-drag-preview') !== null;

/**
 * A finger lands on something that can be dragged, rests there and slides on.
 * Says whether it was picked up by then. Needs fake timers.
 */
export function liftWithFinger(item: HTMLElement, restMs: number): boolean {
  item.dispatchEvent(touchEvent('touchstart', [at(200)]));
  vi.advanceTimersByTime(restMs);
  item.dispatchEvent(touchEvent('touchmove', [at(150)]));
  const lifted = isLifted();
  item.dispatchEvent(touchEvent('touchend', [], [at(150)]));
  return lifted;
}

/** A mouse button goes down on it, and the mouse moves on at once. */
export function liftWithMouse(item: HTMLElement): boolean {
  const mouse = (type: string, y: number) =>
    // Without `detail` the CDK takes it for the press of a screen reader
    new MouseEvent(type, { ...at(y), bubbles: true, buttons: 1, detail: 1 });
  item.dispatchEvent(mouse('mousedown', 200));
  document.dispatchEvent(mouse('mousemove', 150));
  const lifted = isLifted();
  document.dispatchEvent(mouse('mouseup', 150));
  return lifted;
}
