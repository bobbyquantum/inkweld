/**
 * Ink geometry helpers for freehand canvas strokes.
 *
 * Raw pointer samples are noisy, dense and full-precision — persisting them
 * verbatim makes canvases huge and strokes visibly faceted. These pure
 * helpers turn a captured sample stream into something worth storing:
 * simplified, rounded, and (when pressure is enabled) expanded into a filled
 * outline whose width follows stylus pressure or drawing speed.
 *
 * All functions operate on flat `[x0, y0, x1, y1, …]` coordinate arrays, the
 * same representation used by `CanvasPath.points` and Konva's `Line`.
 */

/** Minimum canvas-space distance between two captured samples. */
export const MIN_SAMPLE_DISTANCE = 1.2;

/** Half-width floor as a fraction of the base radius, so ink never vanishes. */
const MIN_RADIUS_RATIO = 0.25;

/** The ink's width can grow to this multiple of the stroke width. */
export const MAX_RADIUS_RATIO = 1.4;

/** A round end has at least this many pieces, also for the thinnest pen. */
const CAP_PIECES = 12;

/** How far straight pieces may lie beside the curve that they stand for. */
const CURVE_TOLERANCE = 0.05;

/**
 * The same for a wide pen, as a share of its radius. So a circle never has more
 * than 32 pieces, however large the stored width of a stroke is.
 */
const WIDE_PEN_TOLERANCE = 0.005;

/** The most pieces that stand for the curve between two points. */
const MAX_CURVE_PIECES = 32;

/** The most pieces for all curves of a path, if it has fewer points than this. */
const MAX_PATH_PIECES = 40_000;

/** Points closer together than this are one place. */
const SAME_PLACE = 1e-6;

/** Smoothing applied to the pressure signal (0 = none, 1 = frozen). */
const PRESSURE_SMOOTHING = 0.55;

/** Speed (canvas units per ms) at which a velocity-driven stroke is thinnest. */
const MAX_SPEED = 2.2;

/** Squared perpendicular distance from (px,py) to the segment (ax,ay)-(bx,by). */
function perpDistanceSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;

  let t = 0;
  if (lenSq > 0) {
    t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
    t = Math.min(Math.max(t, 0), 1);
  }

  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

/**
 * Ramer–Douglas–Peucker simplification, returning the indices of the points
 * worth keeping. Returning indices (rather than points) lets callers thin a
 * parallel array — pressures — with exactly the same decision.
 *
 * Iterative on purpose: a long stroke can be tens of thousands of samples,
 * which is enough to blow a recursive implementation's stack.
 */
export function simplifyIndices(points: number[], epsilon: number): number[] {
  const count = Math.floor(points.length / 2);
  if (count <= 2 || epsilon <= 0) {
    return Array.from({ length: count }, (_, i) => i);
  }

  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;

  const epsilonSq = epsilon * epsilon;
  const stack: [number, number][] = [[0, count - 1]];

  while (stack.length > 0) {
    const [first, last] = stack.pop() as [number, number];
    if (last <= first + 1) continue;

    const ax = points[first * 2];
    const ay = points[first * 2 + 1];
    const bx = points[last * 2];
    const by = points[last * 2 + 1];

    let farthest = -1;
    let farthestDistSq = 0;
    for (let i = first + 1; i < last; i++) {
      const distSq = perpDistanceSq(
        points[i * 2],
        points[i * 2 + 1],
        ax,
        ay,
        bx,
        by,
      );
      if (distSq > farthestDistSq) {
        farthestDistSq = distSq;
        farthest = i;
      }
    }

    if (farthest > 0 && farthestDistSq > epsilonSq) {
      keep[farthest] = 1;
      stack.push([first, farthest], [farthest, last]);
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < count; i++) {
    if (keep[i]) indices.push(i);
  }
  return indices;
}

/** Simplify a flat coordinate array with {@link simplifyIndices}. */
export function simplifyPath(points: number[], epsilon: number): number[] {
  const indices = simplifyIndices(points, epsilon);
  const out: number[] = [];
  for (const i of indices) out.push(points[i * 2], points[i * 2 + 1]);
  return out;
}

/** Pick the values at `indices` from a parallel per-point array. */
export function pickAt(values: number[], indices: number[]): number[] {
  return indices.map((i) => values[i]).filter((v) => v !== undefined);
}

/** How long a line is up to each of its points. */
function lengthsAlong(points: number[]): number[] {
  let length = 0;
  const lengths = [length];
  for (let i = 2; i < points.length - 1; i += 2) {
    length += Math.hypot(
      points[i] - points[i - 2],
      points[i + 1] - points[i - 1],
    );
    lengths.push(length);
  }
  return lengths;
}

/**
 * Add back points where a parallel signal — stroke width — strays from what is
 * drawn between the points geometry alone chose to keep: it changes evenly
 * along the line.
 *
 * Geometric simplification looks only at position, so a *straight* stroke
 * collapses to its two endpoints and takes the pressure swell in the middle
 * with it. This restores the samples that carry that shape.
 */
export function refineByValue(
  points: number[],
  kept: number[],
  values: number[],
  tolerance: number,
): number[] {
  if (kept.length < 2 || tolerance <= 0) return kept;

  const lengths = lengthsAlong(points);
  const result = new Set(kept);
  const stack: [number, number][] = [];
  for (let i = 0; i < kept.length - 1; i++) stack.push([kept[i], kept[i + 1]]);

  while (stack.length > 0) {
    const [from, to] = stack.pop() as [number, number];
    if (to <= from + 1) continue;

    const start = values[from];
    const growth = (values[to] - start) / (lengths[to] - lengths[from] || 1);
    let worst = -1;
    let worstDeviation = tolerance;

    for (let i = from + 1; i < to; i++) {
      const expected = start + growth * (lengths[i] - lengths[from]);
      const deviation = Math.abs((values[i] ?? expected) - expected);
      if (deviation > worstDeviation) {
        worstDeviation = deviation;
        worst = i;
      }
    }

    if (worst >= 0) {
      result.add(worst);
      stack.push([from, worst], [worst, to]);
    }
  }

  return [...result].sort((a, b) => a - b);
}

/**
 * The points between those that are kept at which the canvas has to be told
 * that the line goes straight on: beside a corner whose curve would swing out.
 */
function pointsBesideBends(
  points: number[],
  kept: number[],
  tension: number,
  tolerance: number,
): number[] {
  const at = (i: number): [number, number] => [
    points[i * 2],
    points[i * 2 + 1],
  ];
  const controls = pathControls(kept.flatMap(at), tension, false);
  // A curve strays three quarters as far as what bends it, at the most.
  const farthest = tolerance / 0.75;
  const beside: number[] = [];
  for (let i = 0; i < kept.length - 1; i++) {
    const from = kept[i];
    const to = kept[i + 1];
    if (to <= from + 1) continue;

    const strays = (control: number[] | undefined): boolean =>
      control !== undefined &&
      perpDistanceSq(control[0], control[1], ...at(from), ...at(to)) >
        farthest * farthest;
    if (strays(controls[i]?.slice(2))) beside.push(from + 1);
    if (strays(controls[i + 1]?.slice(0, 2))) beside.push(to - 1);
  }
  return beside;
}

/**
 * Add back the points beside a corner that a smoothed path needs.
 *
 * The canvas draws a curve through the points that are left. Between two that
 * are far apart it swings out before and after a corner, where the hand went
 * straight on: the walls of a house would bulge. With the points next to the
 * corner the curve bends where the hand turned, and nowhere else.
 */
export function refineByCurve(
  points: number[],
  kept: number[],
  tension: number,
  tolerance: number,
): number[] {
  if (kept.length < 3 || tension <= 0) return kept;

  let result = kept;
  let beside = pointsBesideBends(points, result, tension, tolerance);
  while (beside.length > 0) {
    result = [...new Set([...result, ...beside])].sort((a, b) => a - b);
    beside = pointsBesideBends(points, result, tension, tolerance);
  }
  return result;
}

/**
 * Even out the wobbles of a hand: every point moves to the middle of the line
 * that lies within `reach` of it, on both sides. The ends stay where they are,
 * and close to them less of the line is taken.
 */
export function smoothPath(points: number[], reach: number): number[] {
  const count = Math.floor(points.length / 2);
  if (count < 3 || reach <= 0) return [...points];

  // The sum of all places on the line, up to each of its points
  const lengths = lengthsAlong(points);
  const sums = [[0, 0]];
  for (let i = 1; i < count; i++) {
    const [x, y, nextX, nextY] = points.slice(i * 2 - 2, i * 2 + 2);
    const length = lengths[i] - lengths[i - 1];
    const [sumX, sumY] = sums[i - 1];
    sums.push([
      sumX + (length * (x + nextX)) / 2,
      sumY + (length * (y + nextY)) / 2,
    ]);
  }

  /** Asks for the sum up to one distance after the other, each further on. */
  const summing = () => {
    let i = 0;
    return (distance: number): [number, number] => {
      while (i < count - 2 && lengths[i + 1] < distance) i++;
      const [x, y, nextX, nextY] = points.slice(i * 2, i * 2 + 4);
      const part = distance - lengths[i];
      const share = part / (lengths[i + 1] - lengths[i] || 1) / 2;
      const [sumX, sumY] = sums[i];
      return [
        sumX + part * (x + (nextX - x) * share),
        sumY + part * (y + (nextY - y) * share),
      ];
    };
  };
  const sumBefore = summing();
  const sumAfter = summing();

  const total = lengths[count - 1];
  const smooth: number[] = [];
  for (let i = 0; i < count; i++) {
    const half = Math.min(reach, lengths[i], total - lengths[i]);
    if (half <= 0) {
      smooth.push(points[i * 2], points[i * 2 + 1]);
      continue;
    }
    const [fromX, fromY] = sumBefore(lengths[i] - half);
    const [toX, toY] = sumAfter(lengths[i] + half);
    smooth.push((toX - fromX) / (2 * half), (toY - fromY) / (2 * half));
  }
  return smooth;
}

/** Round every coordinate to `decimals` places to keep persisted JSON small. */
export function roundCoords(points: number[], decimals = 2): number[] {
  const factor = 10 ** decimals;
  return points.map((v) => Math.round(v * factor) / factor);
}

/**
 * Translate a flat coordinate array so its bounding box starts at the origin,
 * returning the offset that was removed. `CanvasPath.points` are documented as
 * object-relative; normalizing here keeps drag, paste and duplicate honest and
 * stops far-from-origin strokes from storing huge coordinates.
 */
export function normalizeToOrigin(points: number[]): {
  points: number[];
  offsetX: number;
  offsetY: number;
} {
  if (points.length < 2) return { points: [...points], offsetX: 0, offsetY: 0 };

  let minX = Infinity;
  let minY = Infinity;
  for (let i = 0; i < points.length - 1; i += 2) {
    minX = Math.min(minX, points[i]);
    minY = Math.min(minY, points[i + 1]);
  }

  const out = new Array<number>(points.length);
  for (let i = 0; i < points.length - 1; i += 2) {
    out[i] = points[i] - minX;
    out[i + 1] = points[i + 1] - minY;
  }
  return { points: out, offsetX: minX, offsetY: minY };
}

/**
 * Map a pointer sample to a width multiplier in the 0–1 range.
 *
 * Stylus input reports real pressure. Mouse and trackpad input always reports
 * `0.5`, so speed stands in for pressure instead: fast strokes thin out the
 * way a real pen does, which is what makes mouse ink stop looking like wire.
 */
export function rawWidthFactor(
  pressure: number | undefined,
  pointerType: string | undefined,
  speed: number,
): number {
  const raw =
    pointerType === 'pen' && typeof pressure === 'number' && pressure > 0
      ? pressure
      : 1 - Math.min(speed / MAX_SPEED, 1) * 0.65;

  return Math.min(Math.max(raw, 0.05), 1);
}

/**
 * {@link rawWidthFactor} eased towards the previous sample, so jitter in the
 * pressure signal doesn't show up as lumps in the ink.
 */
export function sampleWidthFactor(
  pressure: number | undefined,
  pointerType: string | undefined,
  speed: number,
  previous: number,
): number {
  const raw = rawWidthFactor(pressure, pointerType, speed);
  return previous * PRESSURE_SMOOTHING + raw * (1 - PRESSURE_SMOOTHING);
}

/** The pen at one place of its way: its middle, and how far it reaches. */
interface PenPlace {
  x: number;
  y: number;
  radius: number;
}

/** The pen's way from one place to the next, and its edge on the left of it. */
interface PenStep {
  length: number;
  /** Which way it goes, as a vector of length 1. */
  x: number;
  y: number;
  /** How far the edge leans inwards, because the pen gets narrower (-1 to 1). */
  lean: number;
  /** Where the edge is, seen from the pen's middle: a vector of length 1. */
  edgeX: number;
  edgeY: number;
}

/** How far the ink may be off where a pen of this radius would reach. */
const penTolerance = (radius: number): number =>
  Math.max(radius * WIDE_PEN_TOLERANCE, CURVE_TOLERANCE);

/** The places that a pen passes, without staying anywhere. */
function penPlaces(
  points: number[],
  widthFactors: number[],
  strokeWidth: number,
  tension: number,
): PenPlace[] {
  const baseRadius = Math.max(strokeWidth, 0.1) / 2;
  const radiusAt = (i: number): number =>
    baseRadius *
    Math.min(
      Math.max(widthFactors[i] ?? 1, MIN_RADIUS_RATIO),
      MAX_RADIUS_RATIO,
    );

  const places: PenPlace[] = [];
  const tolerance = penTolerance(baseRadius);
  // Or a giant pen would draw thousands of circles on top of each other
  const samePlace = Math.max(baseRadius * WIDE_PEN_TOLERANCE, SAME_PLACE);
  walkPath(points, tension, false, tolerance, (x, y, at) => {
    const before = Math.floor(at);
    const start = radiusAt(before);
    const radius = start + (radiusAt(before + 1) - start) * (at - before);
    const last = places.at(-1);
    if (last && Math.hypot(x - last.x, y - last.y) < samePlace) {
      last.radius = Math.max(last.radius, radius);
    } else {
      places.push({ x, y, radius });
    }
  });
  return places;
}

function stepBetween(from: PenPlace, to: PenPlace): PenStep {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const x = (to.x - from.x) / length;
  const y = (to.y - from.y) / length;
  // Where one place lies inside the other, only the larger one can be seen.
  const narrowing = (from.radius - to.radius) / length;
  const lean = Math.min(Math.max(narrowing, -1), 1);
  const out = Math.sqrt(1 - lean * lean);
  return {
    length,
    x,
    y,
    lean,
    edgeX: x * lean - y * out,
    edgeY: y * lean + x * out,
  };
}

/** Append the pen's round edge from where it is, all of `sweep` included. */
function appendArc(
  edge: number[],
  { x, y, radius }: PenPlace,
  { edgeX, edgeY }: { edgeX: number; edgeY: number },
  sweep: number,
): void {
  const flat = Math.max(1 - penTolerance(radius) / radius, 0);
  const piece = Math.min(Math.PI / CAP_PIECES, 2 * Math.acos(flat));
  const pieces = Math.max(Math.ceil(sweep / piece), 1);
  const from = Math.atan2(edgeY, edgeX);
  for (let i = 0; i <= pieces; i++) {
    const angle = from - (sweep * i) / pieces;
    edge.push(x + radius * Math.cos(angle), y + radius * Math.sin(angle));
  }
}

/**
 * How far the edge turns from one step to the next: more than 0 where it is on
 * the outside of the corner. Straight back is half a turn on both edges, or
 * neither of them would go round the tip.
 */
function edgeTurn(arriving: PenStep, leaving: PenStep): number {
  const across = leaving.x * arriving.y - leaving.y * arriving.x;
  const along = arriving.x * leaving.x + arriving.y * leaving.y;
  const isBack = along < 0 && Math.abs(across) < SAME_PLACE;
  const turn = isBack ? Math.PI : Math.atan2(across, along);
  return turn + Math.asin(leaving.lean) - Math.asin(arriving.lean);
}

/** Append the corner that an edge has where the pen turns. */
function appendCorner(
  edge: number[],
  place: PenPlace,
  arriving: PenStep,
  leaving: PenStep,
): void {
  const { x, y, radius } = place;
  if (isSlightTurn(radius, arriving, leaving)) {
    // Where the two pieces of the edge meet
    const edgeX = arriving.edgeX + leaving.edgeX;
    const edgeY = arriving.edgeY + leaving.edgeY;
    const reach = (2 * radius) / (edgeX * edgeX + edgeY * edgeY);
    edge.push(x + edgeX * reach, y + edgeY * reach);
    return;
  }

  const turn = edgeTurn(arriving, leaving);
  if (turn > 0) {
    appendArc(edge, place, arriving, turn);
    return;
  }
  // Through the pen's middle, so that no hole is left on the inside
  edge.push(
    x + arriving.edgeX * radius,
    y + arriving.edgeY * radius,
    x,
    y,
    x + leaving.edgeX * radius,
    y + leaving.edgeY * radius,
  );
}

/**
 * Whether one point does for the corner of an edge: it hardly stands out from
 * the round pen, and both pieces of the edge are long enough to reach it.
 */
function isSlightTurn(
  radius: number,
  arriving: PenStep,
  leaving: PenStep,
): boolean {
  if (arriving.x * leaving.x + arriving.y * leaving.y <= 0) return false;

  const cosine =
    arriving.edgeX * leaving.edgeX + arriving.edgeY * leaving.edgeY;
  const standsOut = radius * (Math.sqrt(2 / (1 + cosine)) - 1);
  const needs = radius * Math.sqrt(Math.max(1 - cosine, 0) / (1 + cosine));
  const room = Math.min(arriving.length, leaving.length) / 2;
  return standsOut <= penTolerance(radius) && needs <= room;
}

/**
 * One edge of the ink: beside the pen from its first place to its last, and
 * around it there. The other edge is the same on the way back.
 */
function edgeBeside(places: PenPlace[]): number[] {
  const edge: number[] = [];
  const end = places.length - 1;
  let arriving = stepBetween(places[0], places[1]);
  for (let i = 1; i < end; i++) {
    const leaving = stepBetween(places[i], places[i + 1]);
    appendCorner(edge, places[i], arriving, leaving);
    arriving = leaving;
  }
  const around = Math.PI - 2 * Math.asin(arriving.lean);
  appendArc(edge, places[end], arriving, around);
  return edge;
}

/**
 * Expand a centreline plus per-point width factors into a closed outline
 * polygon, rendered as a filled shape: all that a round pen covers on its way,
 * which is smoothed when it has some tension.
 *
 * The polygon crosses itself at corners. Around each place that the pen covers
 * it winds at least once, so the non-zero rule of Konva and SVG fills it.
 */
export function buildInkOutline(
  points: number[],
  widthFactors: number[],
  strokeWidth: number,
  tension = 0,
): number[] {
  const places = penPlaces(points, widthFactors, strokeWidth, tension);
  if (places.length === 0) return [];
  if (places.length === 1) {
    const dot: number[] = [];
    appendArc(dot, places[0], { edgeX: 1, edgeY: 0 }, 2 * Math.PI);
    return dot;
  }
  const there = edgeBeside(places);
  places.reverse();
  return there.concat(edgeBeside(places));
}

/** The control points before and after a point, two coordinates each. */
type ControlPoints = [number, number, number, number];

/**
 * Catmull-Rom control points, matching the formula Konva uses for `tension`
 * so exported SVG curves follow the same path as the on-screen stroke. They
 * belong to the point `here`, between its neighbours `before` and `after`.
 */
function controlPoints(
  points: number[],
  before: number,
  here: number,
  after: number,
  tension: number,
): ControlPoints {
  const x = points[here * 2];
  const y = points[here * 2 + 1];
  const x0 = points[before * 2];
  const y0 = points[before * 2 + 1];
  const x2 = points[after * 2];
  const y2 = points[after * 2 + 1];
  const d01 = Math.hypot(x - x0, y - y0);
  const d12 = Math.hypot(x2 - x, y2 - y);
  const total = d01 + d12;
  if (total === 0) return [x, y, x, y];

  const fa = (tension * d01) / total;
  const fb = (tension * d12) / total;
  return [
    x - fa * (x2 - x0),
    y - fa * (y2 - y0),
    x + fb * (x2 - x0),
    y + fb * (y2 - y0),
  ];
}

/** What bends a smoothed path at each point. The ends of an open one have none. */
function pathControls(
  points: number[],
  tension: number,
  closed: boolean,
): (ControlPoints | undefined)[] {
  const count = Math.floor(points.length / 2);
  return Array.from({ length: count }, (_, i) =>
    closed || (i > 0 && i < count - 1)
      ? controlPoints(
          points,
          (i + count - 1) % count,
          i,
          (i + 1) % count,
          tension,
        )
      : undefined,
  );
}

/** Whether the canvas smooths a path, which takes at least three points. */
const isSmoothed = (points: number[], tension: number): boolean =>
  tension > 0 && points.length > 5;

/**
 * A path's points and its curves' control points. A curve stays within its
 * control points, so these bound a smoothed path where its points alone do not.
 */
export function pathHullPoints(
  points: number[],
  tension: number,
  closed = false,
): number[] {
  if (!isSmoothed(points, tension)) return points;
  return [
    ...points,
    ...pathControls(points, tension, closed).flatMap((bends) => bends ?? []),
  ];
}

/**
 * The curve from a point of a smoothed path to the next, as four places: its
 * ends, and between them what bends it. One control point bends the first and
 * the last piece of an open path, which is the same as two that lie two thirds
 * of the way towards it.
 */
function curveBetween(
  points: number[],
  i: number,
  next: number,
  controls: (ControlPoints | undefined)[],
): number[] {
  const x = points[i * 2];
  const y = points[i * 2 + 1];
  const nextX = points[next * 2];
  const nextY = points[next * 2 + 1];
  const after = controls[i];
  const before = controls[next];
  if (after && before) {
    return [x, y, after[2], after[3], before[0], before[1], nextX, nextY];
  }
  const [pullX, pullY] = after?.slice(2) ?? before ?? [x, y];
  return [
    x,
    y,
    x + ((pullX - x) * 2) / 3,
    y + ((pullY - y) * 2) / 3,
    nextX + ((pullX - nextX) * 2) / 3,
    nextY + ((pullY - nextY) * 2) / 3,
    nextX,
    nextY,
  ];
}

/** The place on a curve at `t` (0 to 1), its x (`axis` 0) or its y (1). */
function onCurve(curve: number[], axis: 0 | 1, t: number): number {
  const u = 1 - t;
  return (
    u * u * u * curve[axis] +
    3 * u * u * t * curve[axis + 2] +
    3 * u * t * t * curve[axis + 4] +
    t * t * t * curve[axis + 6]
  );
}

/** How many even pieces stay within a tolerance of a curve (Wang's formula). */
function curvePieces(
  [x0, y0, x1, y1, x2, y2, x3, y3]: number[],
  tolerance: number,
): number {
  const bend = Math.max(
    Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2),
    Math.hypot(x1 - 2 * x2 + x3, y1 - 2 * y2 + y3),
  );
  const pieces = Math.ceil(Math.sqrt((0.75 * bend) / tolerance));
  return Math.max(pieces, 1);
}

/**
 * Go along the line that the canvas draws through a path's points: smoothed
 * when it has some tension, and back to the start when it is closed. Visits
 * all places between which it is straight. The one at 1.5 lies halfway between
 * the second and the third point.
 */
function walkPath(
  points: number[],
  tension: number,
  closed: boolean,
  tolerance: number,
  visit: (x: number, y: number, at: number) => void,
): void {
  const count = Math.floor(points.length / 2);
  if (count === 0) return;

  const controls = isSmoothed(points, tension)
    ? pathControls(points, tension, closed)
    : null;
  const steps = closed && count > 1 ? count : count - 1;
  // With many thousand points there is little to bend between two of them
  const most = Math.min(
    Math.max(Math.floor(MAX_PATH_PIECES / steps), 1),
    MAX_CURVE_PIECES,
  );
  visit(points[0], points[1], 0);
  for (let i = 0; i < steps; i++) {
    const next = (i + 1) % count;
    if (controls) {
      const curve = curveBetween(points, i, next, controls);
      const pieces = Math.min(curvePieces(curve, tolerance), most);
      for (let piece = 1; piece < pieces; piece++) {
        const t = piece / pieces;
        visit(onCurve(curve, 0, t), onCurve(curve, 1, t), i + t);
      }
    }
    visit(points[next * 2], points[next * 2 + 1], i + 1);
  }
}

/** The line that the canvas draws through a path's points, as points itself. */
export function straightenPath(
  points: number[],
  tension: number,
  closed = false,
): number[] {
  const line: number[] = [];
  walkPath(points, tension, closed, CURVE_TOLERANCE, (x, y) => line.push(x, y));
  return line;
}

/**
 * Build an SVG path `d` string for a polyline, optionally smoothed with the
 * same tension model Konva applies on the canvas.
 */
export function buildPathData(
  points: number[],
  tension: number,
  closed: boolean,
): string {
  const count = Math.floor(points.length / 2);
  if (count < 2) return '';

  const at = (i: number): string => `${points[i * 2]},${points[i * 2 + 1]}`;
  const segments = [`M ${at(0)}`];
  if (isSmoothed(points, tension)) {
    const controls = pathControls(points, tension, closed);
    const pieces = closed ? count : count - 1;
    for (let i = 0; i < pieces; i++) {
      const next = (i + 1) % count;
      const after = controls[i]?.slice(2);
      const before = controls[next]?.slice(0, 2);
      // The first and last piece of an open path have one control point.
      const curve = after && before ? 'C' : 'Q';
      const bends = [after, before].filter((point) => point !== undefined);
      segments.push(`${curve} ${bends.join(' ')} ${at(next)}`);
    }
  } else {
    for (let i = 1; i < count; i++) segments.push(`L ${at(i)}`);
  }
  if (closed) segments.push('Z');
  return segments.join(' ');
}
