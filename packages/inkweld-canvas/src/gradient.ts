/**
 * Gradient fills and SVG escaping, shared by the app's renderer and the SVG
 * builder. Pure.
 */

import { DEGREES, isCssColor, plainColor, readCssNumber } from './color';

// ─── Gradient fills ─────────────────────────────────────────────────────────
//
// Shape fills may hold a CSS gradient string (produced by the gradient
// designer). Konva and SVG export can't consume the CSS syntax directly, so
// it is parsed once here and mapped to each target.

/** One parsed gradient color stop. */
export interface GradientStop {
  /** 0–1 position along the gradient */
  offset: number;
  /** A colour that is safe to hand to a canvas and to an SVG */
  color: string;
}

/** A parsed CSS gradient. */
export interface ParsedGradient {
  type: 'linear' | 'radial';
  /** CSS angle in degrees (0 = to top, 90 = to right). Linear only. */
  angle: number;
  stops: GradientStop[];
}

/** True when a fill value is a CSS gradient string. */
export function isGradientFill(fill: string | undefined): fill is string {
  return !!fill && /^(linear|radial)-gradient\(/.test(fill.trim());
}

/** Split a text at each separator that is not in brackets, as in `rgb(1, 2, 3)`. */
function splitOutside(text: string, separator: RegExp): string[] {
  const parts = [''];
  let depth = 0;
  for (const char of text) {
    if (char === '(') depth++;
    if (char === ')') depth--;
    if (depth === 0 && separator.test(char)) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim()).filter((part) => part !== '');
}

/** A gradient stop whose position may still need to be inferred. */
interface PendingStop {
  color: string;
  offset: number | null;
}

/**
 * CSS angles of the `to <side or corner>` directions. CSS aims a corner so the
 * gradient's middle meets the other two, which depends on the box and is only
 * this angle on a square; a parsed gradient does not know its box.
 */
const DIRECTION_ANGLES: Readonly<Record<string, number>> = {
  top: 0,
  'top right': 45,
  right: 90,
  'bottom right': 135,
  bottom: 180,
  'bottom left': 225,
  left: 270,
  'top left': 315,
};

/** The angle of a `to ...` direction, with its words in either order. */
function directionAngle(direction: string): number | null {
  const words = direction.split(/\s+/).slice(1);
  const vertical = words.filter((word) => word === 'top' || word === 'bottom');
  const horizontal = words.filter((word) => word === 'left' || word === 'right');
  return DIRECTION_ANGLES[[...vertical, ...horizontal].join(' ')] ?? null;
}

/** CSS default: "to bottom" */
const DOWN = 180;

/** CSS angle from the first gradient argument, or null when it's a stop. */
function readGradientAngle(first: string): number | null {
  const text = first.toLowerCase();
  if (/^to\s/.test(text)) return directionAngle(text);
  // The shape of a radial gradient, which is always drawn as a round one.
  if (/^(circle|ellipse|closest-|farthest-|at\s)[\w\s.%-]*$/.test(text)) {
    return DOWN;
  }
  return readCssNumber(text, DEGREES);
}

/** Where a stop stands, 0–1, or null for anything but a percentage. */
function readPosition(text: string): number | null {
  const percent = text === '0' ? 0 : readCssNumber(text, { '%': 1 });
  return percent === null ? null : Math.min(Math.max(percent, 0), 100) / 100;
}

/** Read `color`, `color 20%` or `color 20% 40%`, which stands for two stops. */
function readStop(part: string): { stops: PendingStop[]; complete: boolean } {
  const [text, ...positions] = splitOutside(part, /\s/);
  if (!isCssColor(text)) return { stops: [], complete: false };
  const offsets = positions.map(readPosition);
  const color = plainColor(text);
  return {
    stops: (offsets.length > 0 ? offsets : [null])
      .slice(0, 2)
      .map((offset) => ({ color, offset })),
    complete: offsets.length <= 2 && !offsets.includes(null),
  };
}

/**
 * Give each stop its position as CSS does: none lies before the one ahead of
 * it, and those that name none are spread evenly between their neighbours.
 */
function placeStops(stops: PendingStop[]): GradientStop[] {
  stops[0].offset ??= 0;
  const last = stops.at(-1);
  if (last) last.offset ??= 1;
  let reached = 0;
  for (const stop of stops) {
    if (stop.offset === null) continue;
    reached = Math.max(reached, stop.offset);
    stop.offset = reached;
  }
  for (let i = 0; i < stops.length; i++) {
    if (stops[i].offset !== null) continue;
    let next = i;
    while (stops[next].offset === null) next++;
    const previous = stops[i - 1].offset as number;
    const step = ((stops[next].offset as number) - previous) / (next - i + 1);
    for (let j = i; j < next; j++) {
      stops[j].offset = previous + step * (j - i + 1);
    }
  }
  return stops as GradientStop[];
}

/**
 * Read a CSS `linear-gradient(...)` / `radial-gradient(...)` string, and name
 * the parts of it that are not drawn: a colour that is none, a position in
 * pixels, a hint between two stops. The gradient does without them, and is
 * null when no colour is left.
 */
export function readCssGradient(fill: string): {
  gradient: ParsedGradient | null;
  unread: string[];
} {
  const match = /^(linear|radial)-gradient\((.*)\)$/s.exec(fill.trim());
  if (!match) return { gradient: null, unread: [fill] };

  const parts = splitOutside(match[2], /,/);
  const angle = readGradientAngle(parts[0] ?? '');
  const read = (angle === null ? parts : parts.slice(1)).map((part) => ({
    part,
    ...readStop(part),
  }));
  const unread = read.filter((stop) => !stop.complete).map((stop) => stop.part);
  const stops = read.flatMap((stop) => stop.stops);
  if (stops.length === 0) return { gradient: null, unread };
  // One colour alone fills everything.
  if (stops.length === 1) stops.push({ ...stops[0], offset: 1 });

  const type = match[1] as ParsedGradient['type'];
  const gradient = { type, angle: angle ?? DOWN, stops: placeStops(stops) };
  return { gradient, unread };
}

/** The gradient in a CSS string, as far as it can be drawn. */
export function parseCssGradient(fill: string): ParsedGradient | null {
  return readCssGradient(fill).gradient;
}

/**
 * The start/end points of a linear gradient across a `width`×`height` box
 * centred at `center`, for a CSS angle (0deg = to top, clockwise).
 */
export function linearGradientLine(
  angle: number,
  width: number,
  height: number,
  center: { x: number; y: number },
): { start: { x: number; y: number }; end: { x: number; y: number } } {
  const radians = (angle * Math.PI) / 180;
  const dx = Math.sin(radians);
  const dy = -Math.cos(radians);
  // CSS gradient-line length for a box (per spec).
  const length =
    (Math.abs(width * dx) + Math.abs(height * dy)) / 2 || Math.max(width, 1);
  return {
    start: { x: center.x - dx * length, y: center.y - dy * length },
    end: { x: center.x + dx * length, y: center.y + dy * length },
  };
}

/**
 * The box a shape's gradient spans, in the shape's own units. A polygon's comes
 * from its points, as an edit to them leaves its width and height as they were.
 * Ellipses draw around their origin; everything else from the top-left.
 */
export function canvasGradientBox(shape: {
  shapeType: string;
  width: number;
  height: number;
  points?: number[];
}): { width: number; height: number; center: { x: number; y: number } } {
  const { shapeType, width, height, points } = shape;
  if (shapeType === 'ellipse') return { width, height, center: { x: 0, y: 0 } };
  if (shapeType !== 'polygon' || !points || points.length < 2) {
    return { width, height, center: { x: width / 2, y: height / 2 } };
  }
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let i = 0; i < points.length - 1; i += 2) {
    left = Math.min(left, points[i]);
    right = Math.max(right, points[i]);
    top = Math.min(top, points[i + 1]);
    bottom = Math.max(bottom, points[i + 1]);
  }
  return {
    width: right - left,
    height: bottom - top,
    center: { x: (left + right) / 2, y: (top + bottom) / 2 },
  };
}

/** What XML has no place for, such as the soft line breaks of a slide's title. */
const NOT_IN_XML =
  /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu;

/**
 * Text with a space for every character that XML does not allow. A single one
 * would make the whole document unreadable.
 */
export function xmlText(s: string): string {
  return s.replaceAll(NOT_IN_XML, ' ');
}

/** Escape text for SVG output. */
export function svgEsc(s: string): string {
  return xmlText(s).replaceAll(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c] ?? c,
  );
}
