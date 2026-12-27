/**
 * What the canvas paints around straight lines beside the lines themselves: the
 * head of an arrow, and the tips of sharp corners.
 */

import { type CanvasRect, grownRect, rectAround } from './rect';

/** The length of an arrow's head, which is as wide as it is long. */
const ARROW_HEAD_SIZE = 10;

/**
 * How far the tip of a corner may stick out, in halves of the line's width. A
 * corner whose tip would be longer is cut off. This is what a canvas does when
 * nobody asks for something else; SVG has another limit.
 */
export const MITER_LIMIT = 10;

interface Point {
  x: number;
  y: number;
}

/**
 * The corners of an arrow's head: its tip at the last point, then the two at
 * the back. It points where the last piece of the line that has a length does.
 * A single point has none.
 */
export function arrowHead(points: number[]): number[] {
  if (points.length < 4) return [];
  const last = points.length - 2;
  const x = points[last];
  const y = points[last + 1];
  let from = last - 2;
  while (from >= 0 && points[from] === x && points[from + 1] === y) from -= 2;
  const angle =
    from < 0 ? 0 : Math.atan2(y - points[from + 1], x - points[from]);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const back = { x: x - ARROW_HEAD_SIZE * cos, y: y - ARROW_HEAD_SIZE * sin };
  const across = {
    x: (-sin * ARROW_HEAD_SIZE) / 2,
    y: (cos * ARROW_HEAD_SIZE) / 2,
  };
  return [
    x,
    y,
    back.x + across.x,
    back.y + across.y,
    back.x - across.x,
    back.y - across.y,
  ];
}

/** Where a corner's outline ends, or null when it is cut off or has no tip. */
function cornerTip(
  before: Point,
  corner: Point,
  after: Point,
  halfWidth: number,
): number[] | null {
  const [a, b] = [before, after].map(({ x, y }) => {
    const length = Math.hypot(x - corner.x, y - corner.y);
    return { x: (x - corner.x) / length, y: (y - corner.y) / length };
  });
  // The two directions together point into the corner, and the tip points away.
  // They are as long as twice the cosine of half the angle between them.
  const inwards = { x: a.x + b.x, y: a.y + b.y };
  const length = Math.hypot(inwards.x, inwards.y);
  const sine = Math.sqrt(Math.max(0, 1 - (length / 2) ** 2));
  if (length === 0 || sine * MITER_LIMIT < 1) return null;
  const reach = halfWidth / sine / length;
  return [corner.x - inwards.x * reach, corner.y - inwards.y * reach];
}

/** The tips of a line's corners, which its width alone does not account for. */
function cornerTips(
  points: number[],
  halfWidth: number,
  closed: boolean,
): number[] {
  const corners: Point[] = [];
  const add = (x: number, y: number) => {
    const last = corners.at(-1);
    if (last?.x !== x || last.y !== y) corners.push({ x, y });
  };
  for (let i = 0; i < points.length - 1; i += 2) add(points[i], points[i + 1]);
  // Back to the start and on to the second point, so every corner has two sides
  if (closed && corners.length > 1) {
    add(corners[0].x, corners[0].y);
    add(corners[1].x, corners[1].y);
  }
  return corners
    .slice(1, -1)
    .flatMap(
      (corner, i) =>
        cornerTip(corners[i], corner, corners[i + 2], halfWidth) ?? [],
    );
}

/** The area that a line's ink covers. Null when it has no points. */
export function lineInk(
  points: number[],
  halfWidth: number,
  closed = false,
): CanvasRect | null {
  const line = rectAround(points);
  if (!line || halfWidth <= 0) return line;
  const { x, y, width, height } = grownRect(line, halfWidth);
  return rectAround([
    x,
    y,
    x + width,
    y + height,
    ...cornerTips(points, halfWidth, closed),
  ]);
}
