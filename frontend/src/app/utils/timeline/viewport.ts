/**
 * The visible window of a horizontal timeline, and conversions between ticks
 * and pixels.
 *
 * Ticks are {@link bigint}s (a calendar can count days from a far-off epoch),
 * pixels are numbers. A viewport keeps a whole tick near its left edge as the
 * anchor and does the rest in floating point relative to it, so positions stay
 * exact far from tick 0 and panning is smooth even when one tick is wider
 * than a pixel.
 */
import {
  isValidTimePointFor,
  type TimePoint,
  timePointToAbsolute,
  type TimeSystem,
  unitLengthInTicks,
  unitMinValue,
  unitStartTick,
} from '@models/time-system';
import type { TimelineEra, TimelineEvent } from '@models/timeline.model';

export interface TimelineViewport {
  /** A tick at or just left of the left edge. */
  readonly anchor: bigint;
  /** X of the anchor tick, in pixels. */
  readonly offset: number;
  /** Pixels per tick. */
  readonly scale: number;
}

/** A range of ticks; `end` is exclusive. */
export interface TickRange {
  readonly start: bigint;
  readonly end: bigint;
}

/** Widest a single tick may get when zooming in, in pixels. */
export const MAX_TICK_PX = 160;

/** Convert a tick to an x coordinate. */
export function tickToX(tick: bigint, view: TimelineViewport): number {
  return Number(tick - view.anchor) * view.scale + view.offset;
}

/** The tick whose span contains `x`. */
export function xToTick(x: number, view: TimelineViewport): bigint {
  return view.anchor + BigInt(Math.floor((x - view.offset) / view.scale));
}

/** Move the anchor back to the left edge so later arithmetic stays exact. */
function rebase(view: TimelineViewport): TimelineViewport {
  const shift = Math.floor(-view.offset / view.scale);
  if (shift === 0) return view;
  return {
    anchor: view.anchor + BigInt(shift),
    offset: view.offset + shift * view.scale,
    scale: view.scale,
  };
}

/** The ticks visible in `width` pixels, including partly visible ones. */
export function visibleRange(view: TimelineViewport, width: number): TickRange {
  return { start: xToTick(0, view), end: xToTick(width, view) + 1n };
}

/** A viewport that shows `range` across `width`, with `padding` px each side. */
export function fitRange(
  range: TickRange,
  width: number,
  padding = 0
): TimelineViewport {
  const inner = Math.max(1, width - padding * 2);
  const ticks = Math.max(1, Number(range.end - range.start));
  const scale = Math.min(MAX_TICK_PX, inner / ticks);
  // A range too short to fill the width at the widest tick is centred.
  const left = (width - ticks * scale) / 2;
  return rebase({ anchor: range.start, offset: left, scale });
}

/** Move the timeline by `dx` pixels (positive drags content right). */
export function panBy(view: TimelineViewport, dx: number): TimelineViewport {
  return rebase({ ...view, offset: view.offset + dx });
}

/**
 * Zoom by `factor` (above 1 zooms in), keeping the tick under `pivotX` in
 * place. `minScale` limits how far out it goes.
 */
export function zoomAt(
  view: TimelineViewport,
  factor: number,
  pivotX: number,
  minScale = 0
): TimelineViewport {
  const scale = Math.min(MAX_TICK_PX, Math.max(minScale, view.scale * factor));
  if (scale === view.scale) return view;
  const ticksToPivot = (pivotX - view.offset) / view.scale;
  return rebase({
    anchor: view.anchor,
    offset: pivotX - ticksToPivot * scale,
    scale,
  });
}

/** Keep the scale and put `tick` at the middle of `width`. */
export function centerOn(
  view: TimelineViewport,
  tick: bigint,
  width: number
): TimelineViewport {
  return rebase({ anchor: tick, offset: width / 2, scale: view.scale });
}

/** The first tick of the calendar; there are no dates before it. */
export function firstTick(system: TimeSystem): bigint {
  return unitStartTick(system, [String(unitMinValue(system, 0))]);
}

/** The tick of `point`, or null when it doesn't fit `system`. */
export function safeTick(
  point: TimePoint | undefined,
  system: TimeSystem
): bigint | null {
  if (!point || !isValidTimePointFor(point, system)) return null;
  return timePointToAbsolute(point, system);
}

/**
 * The span of an event or era. An end date is inclusive, so a range runs to
 * the end of its last tick; an instant spans its own tick. An end that is
 * missing, corrupt or before the start counts as the start.
 */
export function itemRange(
  item: Pick<TimelineEvent, 'start' | 'end'>,
  system: TimeSystem
): TickRange | null {
  const start = safeTick(item.start, system);
  if (start === null) return null;
  const end = safeTick(item.end, system);
  return { start, end: (end !== null && end > start ? end : start) + 1n };
}

/** The range that covers every event and era, or null when there are none. */
export function contentRange(
  system: TimeSystem,
  events: readonly TimelineEvent[],
  eras: readonly TimelineEra[]
): TickRange | null {
  let result: TickRange | null = null;
  for (const item of [...events, ...eras]) {
    const range = itemRange(item, system);
    if (!range) continue;
    result = result
      ? {
          start: range.start < result.start ? range.start : result.start,
          end: range.end > result.end ? range.end : result.end,
        }
      : range;
  }
  return result;
}

/** Top units shown on a timeline that has nothing on it. */
const EMPTY_TOP_UNITS = 10n;

/**
 * The range to show when a timeline opens: everything on it. A single moment
 * gets some room around it, and an empty timeline shows ten top units
 * (years) around `around`, a value of the top unit.
 */
export function initialRange(
  system: TimeSystem,
  events: readonly TimelineEvent[],
  eras: readonly TimelineEra[],
  around = defaultTopValue(system)
): TickRange {
  const content = contentRange(system, events, eras);
  if (!content) {
    const first = around - EMPTY_TOP_UNITS / 2n;
    const start = unitStartTick(system, [first.toString()]);
    const earliest = firstTick(system);
    return {
      start: start < earliest ? earliest : start,
      end: unitStartTick(system, [(first + EMPTY_TOP_UNITS).toString()]),
    };
  }
  if (content.end - content.start > 1n) return content;
  // One moment: show one unit of the next size up (a month for a day) on
  // each side, or a few ticks when the calendar has only one unit.
  const parent = system.unitLabels.length - 2;
  const room = parent >= 0 ? unitLengthInTicks(system, parent) : 5n;
  return { start: content.start - room, end: content.end + room };
}

/**
 * A sensible top-unit value for a calendar with no dates yet: this year for
 * the real-world calendars, otherwise 5 (so the view starts at the epoch).
 */
export function defaultTopValue(system: TimeSystem): bigint {
  return isRealWorldCalendar(system)
    ? BigInt(new Date().getFullYear())
    : EMPTY_TOP_UNITS / 2n;
}

/** Whether years in `system` are the real world's. */
export function isRealWorldCalendar(system: TimeSystem): boolean {
  return system.id === 'gregorian' || system.id === 'iso-year';
}
