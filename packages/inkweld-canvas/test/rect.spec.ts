import { describe, expect, it } from 'vitest';

import {
  grownRect,
  rectAround,
  rectIntersection,
  rectsOverlap,
  rectUnion,
} from '../src/rect';

describe('areas', () => {
  const area = { x: 0, y: 0, width: 10, height: 10 };

  it('tells overlapping areas from those that only touch', () => {
    expect(rectsOverlap(area, { ...area, x: 9 })).toBe(true);
    expect(rectsOverlap(area, { ...area, x: 10 })).toBe(false);
    expect(rectsOverlap(area, { ...area, y: -10 })).toBe(false);
  });

  it('finds what two areas share', () => {
    const other = { x: 4, y: -5, width: 100, height: 8 };
    expect(rectIntersection(area, other)).toEqual({
      x: 4,
      y: 0,
      width: 6,
      height: 3,
    });
    const apart = rectIntersection(area, { ...area, x: 50, y: 50 });
    expect([apart.width, apart.height]).toEqual([0, 0]);
  });

  it('finds the area around two others, some points, or itself', () => {
    expect(rectUnion(area, { x: 20, y: -5, width: 5, height: 5 })).toEqual({
      x: 0,
      y: -5,
      width: 25,
      height: 15,
    });
    expect(rectAround([3, 4, -1, 9, 2, 2])).toEqual({
      x: -1,
      y: 2,
      width: 4,
      height: 7,
    });
    expect(rectAround([])).toBeNull();
    expect(grownRect(area, 2)).toEqual({ x: -2, y: -2, width: 14, height: 14 });
    expect(grownRect(area, 2, 1)).toEqual({
      x: -2,
      y: -1,
      width: 14,
      height: 12,
    });
  });
});
