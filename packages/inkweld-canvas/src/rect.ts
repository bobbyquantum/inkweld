/** Rectangular areas of a canvas. */

/** A rectangular area in canvas coordinates. */
export interface CanvasRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Whether two areas share any space. Touching edges do not count. */
export function rectsOverlap(a: CanvasRect, b: CanvasRect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

/** The space that two areas share, which can be none. */
export function rectIntersection(a: CanvasRect, b: CanvasRect): CanvasRect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
}

/** The smallest area with some points in it, or null when there are none. */
export function rectAround(points: number[]): CanvasRect | null {
  if (points.length < 2) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let i = 0; i < points.length - 1; i += 2) {
    const x = points[i] ?? 0;
    const y = points[i + 1] ?? 0;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The smallest area that holds two others. */
export function rectUnion(a: CanvasRect, b: CanvasRect): CanvasRect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** An area with some more on either side, and above and below. */
export function grownRect(
  rect: CanvasRect,
  across: number,
  down = across,
): CanvasRect {
  return {
    x: rect.x - across,
    y: rect.y - down,
    width: rect.width + across * 2,
    height: rect.height + down * 2,
  };
}
