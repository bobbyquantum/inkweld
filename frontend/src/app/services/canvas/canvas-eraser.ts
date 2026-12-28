/**
 * What the eraser touches. Worked out from the objects themselves, because the
 * canvas's own layers don't answer the pointer while a tool draws.
 */
import {
  arrowHead,
  type CanvasLayer,
  type CanvasObject,
  canvasObjectBounds,
  type CanvasPath,
  type CanvasRect,
  type CanvasShape,
  type CanvasText,
  estimateTextSize,
  grownRect,
  isGradientFill,
  isOpaqueColor,
  layoutCanvasText,
  parseCssGradient,
  rectAround,
  rectsOverlap,
  straightenPath,
  type TextMeasurer,
} from '@inkweld/canvas';

export interface CanvasPoint {
  x: number;
  y: number;
}

/** What the eraser covers on its way from one place to the next. */
export interface EraserWipe {
  from: CanvasPoint;
  to: CanvasPoint;
  radius: number;
}

/** What an object draws. */
interface Drawing {
  /** Its lines, each as a row of points. A picture has none. */
  lines: number[][];
  /** Half the width of these lines. */
  halfWidth: number;
  /** The corners of the area that it fills, if there is one. */
  area: number[] | null;
}

/** An object where it is on the canvas. */
export interface ObjectOutline {
  /** A box around all of it. Null when it draws nothing. */
  bounds: CanvasRect | null;
  /** Worked out when it is first asked for, which it is for few objects. */
  drawing(): Drawing;
}

/** How many corners stand for an ellipse. */
const ELLIPSE_CORNERS = 48;

/** Where a line of text starts, as a share of the room that it leaves. */
const TEXT_START: Readonly<Record<string, number>> = { center: 0.5, right: 1 };

const closedLine = (corners: number[]): number[] => [
  ...corners,
  ...corners.slice(0, 2),
];

const boxCorners = (width: number, height: number): number[] =>
  closedLine([0, 0, width, 0, width, height, 0, height]);

/** Whether a fill paints anything. Assistants also write "transparent". */
const isPainted = (fill: string | undefined): fill is string =>
  !!fill && fill !== 'transparent';

function pathDrawing(obj: CanvasPath): Drawing {
  // Ink that swells is one line, without curves or an area of its own.
  const swells = !!obj.pressures?.length;
  const closed = obj.closed && !swells;
  const line = straightenPath(obj.points, swells ? 0 : obj.tension, closed);
  return {
    lines: [line],
    halfWidth: obj.strokeWidth / 2,
    area: closed && isPainted(obj.fill) ? line : null,
  };
}

function shapeCorners({ shapeType, width, height, points }: CanvasShape) {
  if (shapeType === 'polygon') return closedLine(points ?? []);
  if (shapeType !== 'ellipse') return boxCorners(width, height);
  // The only shape that lies around its place instead of beside it
  const corners = Array.from({ length: ELLIPSE_CORNERS }, (_, i) => {
    const angle = (i / ELLIPSE_CORNERS) * Math.PI * 2;
    return [(Math.cos(angle) * width) / 2, (Math.sin(angle) * height) / 2];
  });
  return closedLine(corners.flat());
}

function shapeDrawing(obj: CanvasShape): Drawing {
  const halfWidth = obj.strokeWidth / 2;
  if (obj.shapeType === 'line' || obj.shapeType === 'arrow') {
    const line = obj.points ?? [0, 0, obj.width, 0];
    const head = obj.shapeType === 'arrow' ? closedLine(arrowHead(line)) : [];
    return { lines: [line, head], halfWidth, area: null };
  }
  const edge = shapeCorners(obj);
  return { lines: [edge], halfWidth, area: isPainted(obj.fill) ? edge : null };
}

/** A line of text counts as a stroke that is as thick as the text is high. */
function textDrawing(obj: CanvasText, measure: TextMeasurer): Drawing {
  const { lines, width, lineHeightPx } = layoutCanvasText(obj, measure);
  const half = lineHeightPx / 2;
  return {
    lines: lines.map((line, i) => {
      const start = (width - line.width) * (TEXT_START[obj.align] ?? 0);
      // Its round ends are part of the text, not beside it.
      const inset = Math.min(half, line.width / 2);
      const y = i * lineHeightPx + half;
      const middle = [start + inset, y, start + line.width - inset, y];
      return line.width > 0 ? middle : [];
    }),
    halfWidth: half,
    area: null,
  };
}

/** What an object draws in its own coordinates. Pins are never erased. */
function ownDrawing(obj: CanvasObject, measure: TextMeasurer): Drawing {
  switch (obj.type) {
    case 'path':
      return pathDrawing(obj);
    case 'shape':
      return shapeDrawing(obj);
    case 'text':
      return textDrawing(obj, measure);
    case 'image':
      return {
        lines: [],
        halfWidth: 0,
        area: boxCorners(obj.width, obj.height),
      };
    default:
      return { lines: [], halfWidth: 0, area: null };
  }
}

/** Points of an object where they are on the canvas. */
function onCanvas(obj: CanvasObject, points: number[]): number[] {
  const angle = (obj.rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const placed: number[] = [];
  for (let i = 0; i < points.length - 1; i += 2) {
    const x = points[i] * obj.scaleX;
    const y = points[i + 1] * obj.scaleY;
    placed.push(obj.x + x * cos - y * sin, obj.y + x * sin + y * cos);
  }
  return placed;
}

function placedDrawing(obj: CanvasObject, measure: TextMeasurer): Drawing {
  const own = ownDrawing(obj, measure);
  const lines = own.lines
    .filter(line => line.length > 1)
    .map(line => onCanvas(obj, line));
  // A line that is stretched one way only is thicker in one direction. This is
  // in between.
  const halfWidth =
    own.halfWidth * Math.sqrt(Math.abs(obj.scaleX * obj.scaleY));
  return { lines, halfWidth, area: own.area && onCanvas(obj, own.area) };
}

export function objectOutline(
  obj: CanvasObject,
  measure: TextMeasurer = estimateTextSize
): ObjectOutline {
  let drawing: Drawing | undefined;
  return {
    bounds: canvasObjectBounds(obj, measure),
    drawing: () => (drawing ??= placedDrawing(obj, measure)),
  };
}

/** The place between `a` and `b` that is closest to `point`. */
function closestTo(
  point: CanvasPoint,
  a: CanvasPoint,
  b: CanvasPoint
): CanvasPoint {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  if (length === 0) return a;
  const along = ((point.x - a.x) * dx + (point.y - a.y) * dy) / length;
  const t = Math.min(Math.max(along, 0), 1);
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/** Where the way from `a` to `b` crosses the one from `c` to `d`, if it does. */
function crossing(
  a: CanvasPoint,
  b: CanvasPoint,
  c: CanvasPoint,
  d: CanvasPoint
): CanvasPoint | null {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const [ex, ey] = [d.x - c.x, d.y - c.y];
  const turn = dx * ey - dy * ex;
  if (turn === 0) return null;
  const t = ((c.x - a.x) * ey - (c.y - a.y) * ex) / turn;
  const u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / turn;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/** The spots of one piece of a line that a wipe touches. */
function touchedSpots(
  a: CanvasPoint,
  b: CanvasPoint,
  { from, to }: EraserWipe,
  reach: number
): CanvasPoint[] {
  const spots = [closestTo(from, a, b), closestTo(to, a, b), a, b].filter(
    spot => {
      const near = closestTo(spot, from, to);
      return Math.hypot(spot.x - near.x, spot.y - near.y) <= reach;
    }
  );
  const crossed = crossing(a, b, from, to);
  return crossed ? [crossed, ...spots] : spots;
}

/**
 * Whether a wipe touches one of the lines of an object at a spot that can be
 * seen. Being inside a filled shape or on a picture touches no line.
 */
export function wipeTouches(
  wipe: EraserWipe,
  { bounds, drawing }: ObjectOutline,
  isHidden: (spot: CanvasPoint) => boolean = () => false
): boolean {
  const { from, to, radius } = wipe;
  const way = rectAround([from.x, from.y, to.x, to.y]);
  if (!bounds || !way || !rectsOverlap(bounds, grownRect(way, radius))) {
    return false;
  }
  const { lines, halfWidth } = drawing();
  const isTouched = (a: CanvasPoint, b: CanvasPoint) =>
    touchedSpots(a, b, wipe, radius + halfWidth).some(spot => !isHidden(spot));

  return lines.some(line => {
    // A line of one point is a dot.
    for (let i = 0; i < Math.max(line.length - 2, 1); i += 2) {
      const a = { x: line[i], y: line[i + 1] };
      const b = { x: line[i + 2] ?? a.x, y: line[i + 3] ?? a.y };
      if (isTouched(a, b)) return true;
    }
    return false;
  });
}

/**
 * Whether a place is on a picture, or on the area that an object fills. Where
 * the edge of an area crosses itself, all that it goes around is filled.
 */
export function isOnArea(
  { x, y }: CanvasPoint,
  { bounds, drawing }: ObjectOutline
): boolean {
  const spot = { x, y, width: 0, height: 0 };
  if (!bounds || !rectsOverlap(bounds, spot)) return false;
  const { area } = drawing();
  if (!area) return false;
  let turns = 0;
  for (let i = 0; i < area.length - 3; i += 2) {
    const [x1, y1, x2, y2] = area.slice(i, i + 4);
    const side = (x2 - x1) * (y - y1) - (x - x1) * (y2 - y1);
    if (y1 <= y && y2 > y && side > 0) turns++;
    if (y1 > y && y2 <= y && side < 0) turns--;
  }
  return turns !== 0;
}

/**
 * Whether what lies under an object's area can't be seen. A picture may be
 * transparent in places, so what is under it counts as visible.
 */
export function hidesWhatIsBelow(
  obj: CanvasObject,
  layer: Pick<CanvasLayer, 'opacity'>
): boolean {
  if (obj.type !== 'shape' && obj.type !== 'path') return false;
  const { fill, blendMode = 'normal', opacity = 1 } = obj;
  if (!isPainted(fill) || blendMode !== 'normal') return false;
  if (opacity < 1 || layer.opacity < 1) return false;
  if (!isGradientFill(fill)) return isOpaqueColor(fill);
  const stops = parseCssGradient(fill)?.stops ?? [];
  return stops.length > 0 && stops.every(stop => isOpaqueColor(stop.color));
}
