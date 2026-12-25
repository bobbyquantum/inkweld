import {
  GREGORIAN_SYSTEM,
  ISO_YEAR_SYSTEM,
  timePointToAbsolute,
} from '@models/time-system';
import type { TimelineEra, TimelineEvent } from '@models/timeline.model';
import { describe, expect, it } from 'vitest';

import {
  centerOn,
  contentRange,
  defaultTopValue,
  fitRange,
  initialRange,
  itemRange,
  MAX_TICK_PX,
  panBy,
  safeTick,
  tickToX,
  visibleRange,
  xToTick,
  zoomAt,
} from './viewport';

const point = (...units: number[]) => ({
  systemId: 'gregorian',
  units: units.map(String),
});
const event = (
  start: ReturnType<typeof point>,
  end?: ReturnType<typeof point>
): TimelineEvent => ({ id: 'e', trackId: 't', title: 'E', start, end });
const tick = (...units: number[]) =>
  timePointToAbsolute(point(...units), GREGORIAN_SYSTEM);

describe('timeline viewport', () => {
  it('fits a range across the width', () => {
    const view = fitRange({ start: 100n, end: 200n }, 1040, 20);
    expect(tickToX(100n, view)).toBeCloseTo(20);
    expect(tickToX(200n, view)).toBeCloseTo(1020);
    expect(xToTick(520, view)).toBe(150n);
  });

  it('centres a range too short to fill the width', () => {
    const view = fitRange({ start: 5n, end: 6n }, 1000);
    expect(view.scale).toBe(MAX_TICK_PX);
    expect(tickToX(5n, view)).toBeCloseTo(500 - MAX_TICK_PX / 2);
  });

  it('pans smoothly by less than one tick', () => {
    const view = fitRange({ start: 0n, end: 10n }, 1000);
    const panned = panBy(panBy(view, 3), -10);
    expect(tickToX(0n, panned)).toBeCloseTo(-7);
  });

  it('stays exact far from the epoch', () => {
    const far = 10n ** 24n;
    let view = fitRange({ start: far, end: far + 100n }, 1000);
    for (let i = 0; i < 500; i++) view = panBy(view, -37.5);
    expect(tickToX(far + 1875n, view)).toBeCloseTo(0, 5);
  });

  it('zooms around the pivot and respects the limits', () => {
    const view = fitRange({ start: 0n, end: 1000n }, 1000);
    const zoomed = zoomAt(view, 2, 300);
    expect(tickToX(300n, zoomed)).toBeCloseTo(300);
    expect(zoomed.scale).toBe(2);
    expect(zoomAt(view, 1e9, 0).scale).toBe(MAX_TICK_PX);
    expect(zoomAt(view, 0.001, 0, 0.5).scale).toBe(0.5);
  });

  it('centres a tick', () => {
    const view = centerOn({ anchor: 0n, offset: 0, scale: 2 }, 5000n, 800);
    expect(tickToX(5000n, view)).toBeCloseTo(400);
    const range = visibleRange(view, 800);
    expect(range.start).toBe(4800n);
  });

  it('counts an end date as inclusive', () => {
    const range = itemRange(
      event(point(1998, 1, 1), point(1998, 1, 30)),
      GREGORIAN_SYSTEM
    );
    expect(range).toEqual({ start: tick(1998, 1, 1), end: tick(1998, 2, 1) });
    // An end before the start is treated as a moment.
    expect(
      itemRange(event(point(5, 1, 2), point(5, 1, 1)), GREGORIAN_SYSTEM)
    ).toEqual({ start: tick(5, 1, 2), end: tick(5, 1, 3) });
  });

  it('ignores points that do not fit the calendar', () => {
    expect(safeTick(point(1998, 13, 1), GREGORIAN_SYSTEM)).toBeNull();
    expect(safeTick(undefined, GREGORIAN_SYSTEM)).toBeNull();
    expect(contentRange(GREGORIAN_SYSTEM, [event(point(1998))], [])).toBeNull();
  });

  it('covers events and eras', () => {
    const era: TimelineEra = {
      id: 'x',
      name: 'X',
      color: '',
      start: point(1990, 1, 1),
      end: point(1995, 12, 30),
    };
    expect(
      contentRange(GREGORIAN_SYSTEM, [event(point(1998, 1, 1))], [era])
    ).toEqual({ start: tick(1990, 1, 1), end: tick(1998, 1, 2) });
  });

  it('gives a single moment a month either side', () => {
    const range = initialRange(
      GREGORIAN_SYSTEM,
      [event(point(1998, 6, 15))],
      []
    );
    expect(range.start).toBe(tick(1998, 5, 15));
  });

  it('opens an empty timeline on ten years', () => {
    expect(initialRange(GREGORIAN_SYSTEM, [], [], 2000n)).toEqual({
      start: tick(1995, 1, 1),
      end: tick(2005, 1, 1),
    });
    expect(defaultTopValue(ISO_YEAR_SYSTEM)).toBe(
      BigInt(new Date().getFullYear())
    );
  });
});
