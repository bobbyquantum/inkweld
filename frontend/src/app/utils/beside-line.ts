import { type VisibleArea } from '@services/core/viewport.service';

/** What a small window belongs to: a word, a line of the text, a button. */
export interface LineBox {
  left: number;
  top: number;
  bottom: number;
}

/** The most room that a small window takes. */
export interface LargestSize {
  width: number;
  height: number;
}

/** The style of a small window that has `position: fixed`. */
export interface BesideLineStyle {
  left: string;
  top: string;
  'max-height': string;
  translate: string;
}

/** Between a small window and the edge of what can be seen. */
const MARGIN = 8;

/** With less room than this beside the line a window goes over it. */
const LEAST_HEIGHT = 160;

/**
 * Where a small window goes that belongs to a line of the text: below the
 * line, or above it where there is more room, and never behind the keyboard.
 *
 * Read `ViewportService.visibleArea()` in a computed signal, so that an open
 * window moves when the keyboard of a phone opens. What doesn't fit has to
 * scroll inside the window, which is as high as its content otherwise.
 */
export function besideLine(
  line: LineBox,
  size: LargestSize,
  area: VisibleArea,
  gap = 4
): BesideLineStyle {
  const first = area.top + MARGIN;
  const last = area.top + area.height - MARGIN;
  const under = between(first, line.bottom + gap, last);
  const over = between(first, line.top - gap, last);
  const below = last - under;
  const above = over - first;
  const left = Math.max(
    MARGIN,
    Math.min(line.left, area.width - size.width - MARGIN)
  );

  if (Math.max(below, above) < Math.min(LEAST_HEIGHT, size.height)) {
    return style(left, first, Math.min(size.height, last - first));
  }
  if (below >= size.height || below >= above) {
    return style(left, under, Math.min(size.height, below));
  }
  return {
    ...style(left, over, Math.min(size.height, above)),
    // Its height is only known to the browser
    translate: '0px -100%',
  };
}

function between(least: number, value: number, most: number): number {
  return Math.max(least, Math.min(value, most));
}

function style(left: number, top: number, maxHeight: number): BesideLineStyle {
  return {
    left: `${left}px`,
    top: `${top}px`,
    'max-height': `${maxHeight}px`,
    translate: 'none',
  };
}
