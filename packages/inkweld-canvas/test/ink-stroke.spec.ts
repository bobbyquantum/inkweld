import { describe, expect, it } from 'vitest';

import {
  buildInkOutline,
  buildPathData,
  normalizeToOrigin,
  pickAt,
  rawWidthFactor,
  refineByCurve,
  refineByValue,
  roundCoords,
  sampleWidthFactor,
  simplifyIndices,
  simplifyPath,
  smoothPath,
  straightenPath,
} from '../src/ink-stroke';

/** Pull [x, y] pairs out of a flat coordinate array. */
function pairs(flat: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < flat.length - 1; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

/** Places along a line, about `apart` units from each other. */
function placesAlong(line: number[], apart: number): [number, number][] {
  const corners = pairs(line);
  return corners.flatMap(([x, y], i) => {
    const [nextX, nextY] = corners[i + 1] ?? [x, y];
    const steps = Math.ceil(Math.hypot(nextX - x, nextY - y) / apart) || 1;
    return Array.from({ length: steps }, (_, step): [number, number] => [
      x + ((nextX - x) * step) / steps,
      y + ((nextY - y) * step) / steps,
    ]);
  });
}

/** How far a line lies from each of some places, at the most. */
function farthestFrom(line: number[], places: [number, number][]): number {
  const drawn = placesAlong(line, 0.02);
  const gaps = places.map(([x, y]) =>
    Math.min(
      ...drawn.map(([lineX, lineY]) => Math.hypot(lineX - x, lineY - y)),
    ),
  );
  return Math.max(...gaps);
}

describe('simplifyIndices', () => {
  it('returns every index for short paths', () => {
    expect(simplifyIndices([0, 0, 1, 1], 5)).toEqual([0, 1]);
    expect(simplifyIndices([], 5)).toEqual([]);
  });

  it('returns every index when epsilon is zero', () => {
    expect(simplifyIndices([0, 0, 1, 0.4, 2, 0], 0)).toEqual([0, 1, 2]);
  });

  it('drops points that lie within epsilon of the chord', () => {
    // A straight line with a tiny wobble in the middle.
    const points = [0, 0, 5, 0.1, 10, 0];
    expect(simplifyIndices(points, 1)).toEqual([0, 2]);
  });

  it('keeps points that deviate beyond epsilon', () => {
    const points = [0, 0, 5, 4, 10, 0];
    expect(simplifyIndices(points, 1)).toEqual([0, 1, 2]);
  });

  it('handles very long strokes without overflowing the stack', () => {
    const points: number[] = [];
    for (let i = 0; i < 60000; i++) points.push(i, Math.sin(i / 50) * 40);
    expect(() => simplifyIndices(points, 0.5)).not.toThrow();
    expect(simplifyIndices(points, 0.5).length).toBeLessThan(60000);
  });

  it('simplifyPath maps indices back to coordinates', () => {
    expect(simplifyPath([0, 0, 5, 0.1, 10, 0], 1)).toEqual([0, 0, 10, 0]);
  });
});

describe('pickAt', () => {
  it('selects parallel values by index', () => {
    expect(pickAt([1, 2, 3, 4], [0, 2])).toEqual([1, 3]);
  });

  it('drops out-of-range indices', () => {
    expect(pickAt([1, 2], [0, 9])).toEqual([1]);
  });
});

describe('refineByValue', () => {
  /** Points in even steps along a line. */
  const LINE = [0, 0, 3, 4, 6, 8, 9, 12, 12, 16, 15, 20, 18, 24];

  it('passes through when fewer than two points are kept', () => {
    expect(refineByValue(LINE, [0], [1, 2, 3], 0.1)).toEqual([0]);
  });

  it('passes through when the tolerance is disabled', () => {
    expect(refineByValue(LINE, [0, 4], [1, 1, 0, 1, 1], 0)).toEqual([0, 4]);
  });

  it('keeps a straight run when the signal is linear', () => {
    const values = [0, 0.25, 0.5, 0.75, 1];
    expect(refineByValue(LINE, [0, 4], values, 0.1)).toEqual([0, 4]);
  });

  it('goes by the length of the line, not by the number of points', () => {
    // A pen that is slow at first: three short steps and a long one
    const points = [0, 0, 1, 0, 2, 0, 3, 0, 100, 0];
    const values = [1, 0.8, 0.6, 0.4, 0.2];
    expect(refineByValue(points, [0, 4], values, 0.1)).toEqual([0, 3, 4]);
    const evenly = [1, 0.992, 0.984, 0.976, 0.2];
    expect(refineByValue(points, [0, 4], evenly, 0.1)).toEqual([0, 4]);
  });

  it('survives points in the same place', () => {
    const still = [5, 5, 5, 5, 5, 5];
    expect(refineByValue(still, [0, 2], [1, 0.2, 1], 0.1)).toEqual([0, 1, 2]);
  });

  it('restores the peak of a swelling signal', () => {
    const refined = refineByValue(LINE, [0, 4], [0.2, 0.5, 1, 0.5, 0.2], 0.1);
    expect(refined).toContain(2);
    expect(refined[0]).toBe(0);
    expect(refined.at(-1)).toBe(4);
  });

  it('recurses into both halves', () => {
    const values = [0, 1, 0, 1, 0, 1, 0];
    const refined = refineByValue(LINE, [0, 6], values, 0.1);
    expect(refined.length).toBeGreaterThan(3);
    expect(refined).toEqual([...refined].sort((a, b) => a - b));
  });

  it('never drops an index that was already kept', () => {
    const refined = refineByValue(LINE, [0, 2, 5], [0, 0, 0, 0, 0, 0], 0.1);
    expect(refined).toEqual([0, 2, 5]);
  });
});

describe('refineByCurve', () => {
  // The outline of a box, drawn in small steps
  const drawn = placesAlong([0, 0, 100, 0, 100, 80, 0, 80], 5).flat();
  const corners = simplifyIndices(drawn, 0.2);

  /** The line that the canvas draws through the places that are kept. */
  const curveThrough = (kept: number[], tension: number): number[] =>
    straightenPath(
      kept.flatMap((i) => drawn.slice(i * 2, i * 2 + 2)),
      tension,
    );

  it('keeps the points beside a corner, so that a wall stays straight', () => {
    expect(corners).toEqual([0, 20, 36, 56]);
    expect(
      farthestFrom(curveThrough(corners, 0.35), pairs(drawn)),
    ).toBeGreaterThan(5);

    const kept = refineByCurve(drawn, corners, 0.35, 0.2);
    expect(kept).toEqual([0, 19, 20, 21, 35, 36, 37, 56]);
    expect(farthestFrom(curveThrough(kept, 0.35), pairs(drawn))).toBeLessThan(
      0.2,
    );
  });

  it('adds nothing where the line goes on as it was drawn', () => {
    const line = Array.from({ length: 21 }, (_, i) => [i * 5, i * 3]).flat();
    expect(refineByCurve(line, [0, 7, 20], 0.35, 0.2)).toEqual([0, 7, 20]);
    // Every place of a bend is kept already
    const all = Array.from({ length: drawn.length / 2 }, (_, i) => i);
    expect(refineByCurve(drawn, all, 0.35, 0.2)).toEqual(all);
  });

  it('leaves a line alone that is not smoothed', () => {
    expect(refineByCurve(drawn, corners, 0, 0.2)).toEqual(corners);
    expect(refineByCurve(drawn, [0, 56], 0.35, 0.2)).toEqual([0, 56]);
  });
});

describe('smoothPath', () => {
  it('calms a shaky line, and leaves its ends where they are', () => {
    const shaky = Array.from({ length: 41 }, (_, i) => [i * 5, i % 2 ? 2 : -2]);
    const calm = pairs(smoothPath(shaky.flat(), 20));
    expect(calm).toHaveLength(41);
    expect(calm[0]).toEqual([0, -2]);
    expect(calm[40]).toEqual([200, -2]);
    const middle = calm.slice(5, -5).map(([, y]) => Math.abs(y));
    expect(Math.max(...middle)).toBeLessThan(0.3);
  });

  it('does more the further it reaches', () => {
    const corner = placesAlong([0, 0, 50, 0, 50, 50], 5).flat();
    const cutBy = [0, 5, 10, 20].map((reach) => {
      const [x, y] = pairs(smoothPath(corner, reach))[10];
      return Math.hypot(50 - x, y);
    });
    expect(cutBy[0]).toBe(0);
    // The middle of both arms lies a quarter of the reach from each of them
    expect(cutBy[1]).toBeCloseTo((5 / 4) * Math.SQRT2);
    expect(cutBy[2]).toBeCloseTo((10 / 4) * Math.SQRT2);
    expect(cutBy[3]).toBeCloseTo((20 / 4) * Math.SQRT2);
  });

  it('leaves a straight line as it is, however uneven its points are', () => {
    const line = [0, 0, 1, 2, 3, 6, 40, 80, 41, 82, 50, 100];
    const same = smoothPath(line, 12);
    same.forEach((value, i) => expect(value).toBeCloseTo(line[i], 9));
  });

  it('survives points in the same place, and too few of them', () => {
    const still = [5, 5, 5, 5, 5, 5, 9, 5];
    const calm = smoothPath(still, 3);
    expect(calm).toHaveLength(8);
    expect(calm.every(Number.isFinite)).toBe(true);
    expect(smoothPath([1, 2, 3, 4], 5)).toEqual([1, 2, 3, 4]);
    expect(smoothPath([], 5)).toEqual([]);
  });
});

describe('roundCoords', () => {
  it('rounds to two decimals by default', () => {
    expect(roundCoords([1.23456, 9.87654])).toEqual([1.23, 9.88]);
  });

  it('honours an explicit precision', () => {
    expect(roundCoords([1.23456], 3)).toEqual([1.235]);
  });
});

describe('normalizeToOrigin', () => {
  it('moves the bounding box to the origin and reports the offset', () => {
    const result = normalizeToOrigin([100, 50, 110, 70]);
    expect(result.offsetX).toBe(100);
    expect(result.offsetY).toBe(50);
    expect(result.points).toEqual([0, 0, 10, 20]);
  });

  it('passes through degenerate input', () => {
    expect(normalizeToOrigin([])).toEqual({
      points: [],
      offsetX: 0,
      offsetY: 0,
    });
  });
});

describe('rawWidthFactor', () => {
  it('uses stylus pressure directly', () => {
    expect(rawWidthFactor(0.42, 'pen', 0)).toBeCloseTo(0.42, 6);
  });

  it('falls back to speed for mouse input', () => {
    expect(rawWidthFactor(0.5, 'mouse', 0)).toBe(1);
    expect(rawWidthFactor(0.5, 'mouse', 100)).toBeCloseTo(0.35, 6);
  });

  it('ignores a zero pressure reading from a pen', () => {
    expect(rawWidthFactor(0, 'pen', 0)).toBe(1);
  });

  it('clamps into the usable range', () => {
    expect(rawWidthFactor(9, 'pen', 0)).toBe(1);
    expect(rawWidthFactor(0.001, 'pen', 0)).toBe(0.05);
  });
});

describe('sampleWidthFactor', () => {
  it('follows stylus pressure for pen input', () => {
    const heavy = sampleWidthFactor(1, 'pen', 0, 1);
    const light = sampleWidthFactor(0.1, 'pen', 0, 0.1);
    expect(heavy).toBeGreaterThan(light);
  });

  it('thins the stroke as mouse speed rises', () => {
    const slow = sampleWidthFactor(0.5, 'mouse', 0, 1);
    const fast = sampleWidthFactor(0.5, 'mouse', 10, 1);
    expect(fast).toBeLessThan(slow);
  });

  it('stays within 0 and 1', () => {
    expect(sampleWidthFactor(5, 'pen', 0, 1)).toBeLessThanOrEqual(1);
    expect(sampleWidthFactor(0, 'mouse', 1000, 0)).toBeGreaterThan(0);
  });

  it('smooths towards the previous value', () => {
    const jump = sampleWidthFactor(1, 'pen', 0, 0);
    expect(jump).toBeLessThan(1);
    expect(jump).toBeGreaterThan(0);
  });
});

/** A round pen at one place of its way. */
interface Pen {
  x: number;
  y: number;
  radius: number;
}

/** A round pen all along its way, its width changing evenly between points. */
function penAlong(points: number[], factors: number[], width: number): Pen[] {
  return pairs(points).flatMap(([x, y], i, all) => {
    const [nextX, nextY] = all[i + 1] ?? [x, y];
    const next = factors[i + 1] ?? factors[i];
    const steps = Math.ceil(Math.hypot(nextX - x, nextY - y) / 0.3) || 1;
    return Array.from({ length: steps }, (_, step) => {
      const share = step / steps;
      return {
        x: x + (nextX - x) * share,
        y: y + (nextY - y) * share,
        radius: ((factors[i] + (next - factors[i]) * share) * width) / 2,
      };
    });
  });
}

/** Whether a place is filled, by the non-zero rule of Konva and SVG. */
function isFilled(outline: [number, number][], x: number, y: number): boolean {
  let windings = 0;
  outline.forEach(([fromX, fromY], i) => {
    const [toX, toY] = outline[(i + 1) % outline.length];
    if (fromY > y === toY > y) return;
    const crossing = fromX + ((y - fromY) * (toX - fromX)) / (toY - fromY);
    if (crossing > x) windings += toY > fromY ? 1 : -1;
  });
  return windings !== 0;
}

/**
 * Where an outline is filled and the pen was not there, or the other way
 * round. Looked at all over the stroke, but not at the very edge of the pen.
 */
function differences(outline: number[], pen: Pen[]): string[] {
  const corners = pairs(outline);
  const wrong: string[] = [];
  for (let x = -29.3; x < 180; x += 2.9) {
    for (let y = -29.6; y < 140; y += 3.1) {
      const gap = Math.min(
        ...pen.map((at) => Math.hypot(at.x - x, at.y - y) - at.radius),
      );
      if (Math.abs(gap) < 0.1 || isFilled(corners, x, y) === gap < 0) continue;
      wrong.push(`${gap < 0 ? 'missing' : 'too much'} at ${x}, ${y}`);
    }
  }
  return wrong;
}

describe('buildInkOutline', () => {
  const MOUNTAINS = [0, 100, 40, 0, 80, 100, 110, 30, 150, 100];
  const HATCHING = [0, 0, 6, 90, 12, 0, 18, 90, 24, 0, 30, 90];
  const THERE_AND_BACK = [0, 50, 120, 50, 30, 50];
  const SMALL_STEPS = [40, 40, 43, 44, 46, 40, 49, 44, 52, 40, 48, 38];
  const LOOP = Array.from({ length: 25 }, (_, i) => [
    70 - 50 * Math.cos((i * Math.PI) / 12),
    60 - 50 * Math.sin((i * Math.PI) / 12),
  ]).flat();
  const evenly = (points: number[]) => pairs(points).map(() => 1);

  it.each([
    ['mountains', MOUNTAINS, evenly(MOUNTAINS)],
    ['a hatching', HATCHING, evenly(HATCHING)],
    ['a line there and back', THERE_AND_BACK, evenly(THERE_AND_BACK)],
    ['steps smaller than the pen', SMALL_STEPS, evenly(SMALL_STEPS)],
    ['a loop, which stays open in the middle', LOOP, evenly(LOOP)],
    ['mountains with a pen that swells', MOUNTAINS, [0.3, 1.4, 0.5, 1.2, 0.25]],
    ['a hatching that gets lighter', HATCHING, [1.4, 1.1, 0.9, 0.7, 0.5, 0.3]],
    [
      'a wide place beside a narrow one',
      [20, 30, 24, 32, 90, 60],
      [1.4, 0.3, 1],
    ],
    [
      'a pen pressed down and lifted',
      [40, 50, 44, 50, 40, 50],
      [0.3, 1.4, 0.3],
    ],
  ])('fills just what a round pen covers: %s', (_, points, factors) => {
    const outline = buildInkOutline(points, factors, 16);
    const pen = penAlong(points, factors, 16);
    expect(differences(outline, pen)).toEqual([]);
    // None of its corners stands out from the round pen
    const past = pairs(outline).map(([x, y]) =>
      Math.min(...pen.map((at) => Math.hypot(at.x - x, at.y - y) - at.radius)),
    );
    expect(Math.max(...past)).toBeLessThan(0.06);
  });

  // Found by drawing thousands of random strokes beside an exact round pen
  const ZIGZAG = [
    60, 60, 61, 49, 59, 50, 62, 68, 69, 75, 85, 63, 95, 63, 95, 77,
  ];
  const SQUIGGLE = [
    60, 60, 64, 63, 64, 63, 60, 68, 59, 69, 55, 74, 53, 76, 49, 79, 51, 82, 49,
    83,
  ];

  it.each([
    ['corners', ZIGZAG, [1, 1.2, 0.5, 0.4, 1.1, 0.6, 0.4, 0.8], 0, 43.6, 57.3],
    [
      'curves',
      SQUIGGLE,
      [1, 0.5, 0.8, 1.1, 0.4, 1.2, 1.2, 0.4, 0.6, 0.8],
      1,
      68.3,
      100.2,
    ],
  ])(
    'leaves no hole inside of narrow %s of a thick pen',
    (_, points, factors, tension, x, y) => {
      const outline = pairs(buildInkOutline(points, factors, 48, tension));
      expect(isFilled(outline, x, y)).toBe(true);
    },
  );

  it('smooths its way by the tension, as a line without pressure', () => {
    const outline = buildInkOutline(MOUNTAINS, evenly(MOUNTAINS), 16, 0.35);
    const curve = straightenPath(MOUNTAINS, 0.35);
    expect(differences(outline, penAlong(curve, evenly(curve), 16))).toEqual(
      [],
    );
    const straight = penAlong(MOUNTAINS, evenly(MOUNTAINS), 16);
    expect(differences(outline, straight)).not.toEqual([]);
  });

  it('swells evenly between the points of a curve', () => {
    const outline = buildInkOutline(
      [0, 0, 50, 0, 100, 0],
      [0.5, 1, 0.5],
      16,
      1,
    );
    const reachAt = (x: number) =>
      Math.max(
        ...pairs(outline)
          .filter(([edgeX]) => Math.abs(edgeX - x) < 3)
          .map(([, y]) => y),
      );
    expect(reachAt(50)).toBeCloseTo(8, 1);
    expect(reachAt(25)).toBeGreaterThan(5);
    expect(reachAt(25)).toBeLessThan(7);
    expect(reachAt(0)).toBeLessThan(5);
  });

  it('returns an empty outline for no points', () => {
    expect(buildInkOutline([], [], 4)).toEqual([]);
  });

  it('produces a closed dot for a single point', () => {
    const outline = buildInkOutline([10, 10], [1], 4);
    const pts = pairs(outline);
    expect(pts.length).toBeGreaterThan(8);
    for (const [x, y] of pts) {
      expect(Math.hypot(x - 10, y - 10)).toBeCloseTo(2, 5);
    }
  });

  it('wraps a horizontal stroke at half the stroke width', () => {
    const outline = buildInkOutline([0, 0, 10, 0, 20, 0], [1, 1, 1], 4);
    const ys = pairs(outline).map(([, y]) => y);
    expect(Math.max(...ys)).toBeCloseTo(2, 5);
    expect(Math.min(...ys)).toBeCloseTo(-2, 5);
  });

  it('rounds its start behind the first point, as its end past the last', () => {
    const outline = buildInkOutline([10, 0, 20, 0, 30, 0], [1, 1, 1], 8);
    const xs = pairs(outline).map(([x]) => x);
    const pastEnd = Math.max(...xs) - 30;
    expect(pastEnd).toBeGreaterThan(3);
    expect(10 - Math.min(...xs)).toBeCloseTo(pastEnd, 5);
  });

  it('narrows where the width factor is smaller', () => {
    const outline = buildInkOutline([0, 0, 10, 0, 20, 0], [1, 0.3, 1], 10);
    const middle = pairs(outline).filter(([x]) => Math.abs(x - 10) < 0.001);
    expect(middle.length).toBeGreaterThan(0);
    for (const [, y] of middle) {
      expect(Math.abs(y)).toBeLessThan(5);
    }
  });

  it('never collapses to zero width', () => {
    const outline = buildInkOutline([0, 0, 10, 0], [0, 0], 8);
    const ys = pairs(outline).map(([, y]) => Math.abs(y));
    expect(Math.max(...ys)).toBeGreaterThan(0);
  });

  it('makes one dot of a pen that stays, as wide as it was pressed', () => {
    const outline = buildInkOutline([5, 5, 5, 5, 5, 5], [0.5, 1.2, 0.3], 10);
    for (const [x, y] of pairs(outline)) {
      expect(Math.hypot(x - 5, y - 5)).toBeCloseTo(6, 9);
    }
  });

  it('survives duplicate points', () => {
    const outline = buildInkOutline([5, 5, 5, 5, 5, 5], [1, 1, 1], 4);
    expect(outline.length).toBeGreaterThan(0);
    expect(outline.every(Number.isFinite)).toBe(true);
  });

  it('has an end, whatever the stored width is', () => {
    const wall = Array.from({ length: 20_000 }, (_, i) => [i, (i % 2) * 500]);
    for (const width of [1000, 1e6, 1e16, 1e308]) {
      const outline = buildInkOutline(wall.flat(), [], width, 1);
      expect(outline.length).toBeLessThan(2_000_000);
      expect(outline.every(Number.isFinite)).toBe(true);
    }
  });

  it('produces finite geometry for a curved stroke', () => {
    const points: number[] = [];
    const factors: number[] = [];
    for (let i = 0; i < 40; i++) {
      points.push(i * 3, Math.sin(i / 4) * 20);
      factors.push(0.4 + (i % 5) / 10);
    }
    const outline = buildInkOutline(points, factors, 6);
    expect(outline.every(Number.isFinite)).toBe(true);
    expect(outline.length).toBeGreaterThan(points.length);
  });
});

describe('straightenPath', () => {
  it('leaves straight pieces as they are, and closes a closed path', () => {
    const corner = [0, 0, 10, 0, 10, 10];
    expect(straightenPath(corner, 0)).toEqual(corner);
    expect(straightenPath(corner, 0, true)).toEqual([...corner, 0, 0]);
    // Two points have nothing to smooth, and one or none is no line
    expect(straightenPath([0, 0, 10, 0], 0.5)).toEqual([0, 0, 10, 0]);
    expect(straightenPath([1, 2], 0.5, true)).toEqual([1, 2]);
    expect(straightenPath([], 0.5, true)).toEqual([]);
  });

  it('follows the curve through every point', () => {
    const line = straightenPath([0, 0, 50, 50, 100, 0], 1);
    expect(line.slice(0, 2)).toEqual([0, 0]);
    expect(pairs(line)).toContainEqual([50, 50]);
    expect(line.slice(-2)).toEqual([100, 0]);
    // The first piece bends around (0, 50), where Konva has its control point
    const curve = Array.from({ length: 21 }, (_, i): [number, number] => {
      const t = i / 20;
      return [50 * t * t, 100 * t * (1 - t) + 50 * t * t];
    });
    expect(farthestFrom(line, curve)).toBeLessThan(0.06);
  });

  it('takes more pieces for a large curve than for a small one', () => {
    const piecesOf = (size: number) =>
      pairs(straightenPath([0, 0, size, size, size * 2, 0], 0.5)).length - 1;
    expect(piecesOf(0.05)).toBe(2);
    expect(piecesOf(5)).toBeLessThan(piecesOf(50));
    expect(piecesOf(1_000_000)).toBe(64);
  });

  it('goes all the way round a closed path', () => {
    const square = [0, 0, 100, 0, 100, 100, 0, 100];
    const line = straightenPath(square, 1, true);
    expect(line.slice(-2)).toEqual([0, 0]);
    // Every side bulges outwards by the same amount
    const bulges: [number, number][] = [
      [50, -37.5],
      [137.5, 50],
      [50, 137.5],
      [-37.5, 50],
    ];
    expect(farthestFrom(line, bulges)).toBeLessThan(0.06);
  });
});

describe('buildPathData', () => {
  it('returns an empty string for degenerate input', () => {
    expect(buildPathData([1, 2], 0, false)).toBe('');
  });

  it('emits straight segments when tension is zero', () => {
    expect(buildPathData([0, 0, 10, 0, 10, 10], 0, false)).toBe(
      'M 0,0 L 10,0 L 10,10',
    );
  });

  it('closes the path when asked', () => {
    expect(buildPathData([0, 0, 10, 0, 10, 10], 0, true)).toBe(
      'M 0,0 L 10,0 L 10,10 Z',
    );
  });

  it('curves a path with tension, ending pieces with one control point', () => {
    expect(buildPathData([0, 0, 10, 10, 20, 0], 0.5, false)).toBe(
      'M 0,0 Q 5,10 10,10 Q 15,10 20,0',
    );
    expect(buildPathData([0, 0, 10, 10, 20, 10, 30, 0], 0.5, false)).toMatch(
      /^M 0,0 Q \S+ 10,10 C \S+ \S+ 20,10 Q \S+ 30,0$/,
    );
  });

  it('curves a closed path all the way round', () => {
    const square = [0, 0, 100, 0, 100, 100, 0, 100];
    // Each corner's control points lie along the line past it, 50 either side.
    expect(buildPathData(square, 1, true)).toBe(
      'M 0,0 C 50,-50 50,-50 100,0 C 150,50 150,50 100,100 C 50,150 50,150 0,100 C -50,50 -50,50 0,0 Z',
    );
  });

  it('falls back to straight segments for two points even with tension', () => {
    expect(buildPathData([0, 0, 10, 0], 0.5, false)).toBe('M 0,0 L 10,0');
  });

  it('handles coincident points without emitting NaN', () => {
    const d = buildPathData([0, 0, 0, 0, 10, 10], 0.5, false);
    expect(d).not.toContain('NaN');
  });
});
