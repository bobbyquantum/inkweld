/** Dragging events and eras along the timeline. */
import type { TimeSystem } from '@models/time-system';

import { roundToStep, type RulerStep } from './ruler';
import { firstTick, type TickRange } from './viewport';

export type DragKind = 'move' | 'resize-start' | 'resize-end';

/**
 * Where a dragged item ends up. With a `step` the moving edge lands on the
 * closest unit boundary; a moved item keeps its length. A resized item always
 * keeps at least one tick. Nothing goes before the calendar's first date.
 */
export function dragRange(
  kind: DragKind,
  original: TickRange,
  deltaTicks: bigint,
  system: TimeSystem,
  step: RulerStep | null
): TickRange {
  if (deltaTicks === 0n) return original;
  const first = firstTick(system);
  const snap = (tick: bigint): bigint => {
    if (step) return roundToStep(tick, system, step);
    return tick < first ? first : tick;
  };
  switch (kind) {
    case 'move': {
      const start = snap(original.start + deltaTicks);
      return { start, end: start + (original.end - original.start) };
    }
    case 'resize-start': {
      const start = snap(original.start + deltaTicks);
      const last = original.end - 1n;
      return { start: start > last ? last : start, end: original.end };
    }
    case 'resize-end': {
      const end = snap(original.end + deltaTicks);
      const shortest = original.start + 1n;
      return { start: original.start, end: end < shortest ? shortest : end };
    }
  }
}
