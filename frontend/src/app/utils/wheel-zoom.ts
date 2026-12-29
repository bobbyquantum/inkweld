/** A notch of a mouse wheel is at least this far, in pixels. */
const NOTCH_PX = 10;

/**
 * The factor to zoom by for one wheel event, where a notch is one `step`.
 *
 * A mouse wheel sends one event with a large `deltaY` for a notch. Two fingers
 * on a trackpad send one for every frame, with a small `deltaY`: a step for
 * each of them would shoot in from 100% to many times the size.
 */
export function wheelZoomFactor(
  event: Pick<WheelEvent, 'deltaY' | 'deltaMode'>,
  step: number
): number {
  const notches =
    event.deltaMode === WheelEvent.DOM_DELTA_PIXEL
      ? event.deltaY / NOTCH_PX
      : event.deltaY;
  return step ** -Math.max(-1, Math.min(1, notches));
}
