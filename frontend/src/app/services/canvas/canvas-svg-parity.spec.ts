/**
 * The canvas is drawn by Konva, an exported SVG by `@inkweld/canvas`, and the
 * two have to look the same. These tests compare what both make of the same
 * object, so an update of Konva that draws something differently fails here.
 */
import {
  canvasObjectBounds,
  canvasObjectToSvgElement,
  canvasPathToSvg,
} from '@inkweld/canvas';
import type { CanvasPath, CanvasShape } from '@models/canvas.model';
import Konva from 'konva';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { makeCanvas2dStub } from '../../../testing/canvas-2d-stub';
import { CanvasRendererService } from './canvas-renderer.service';

const base = {
  id: 'o',
  layerId: 'l',
  x: 0,
  y: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  visible: true,
  locked: false,
};

const numbersIn = (text: string): number[] =>
  (text.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g) ?? []).map(Number);

function expectClose(actual: number[], expected: number[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 6));
}

describe('an SVG of the canvas', () => {
  beforeAll(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => makeCanvas2dStub()) as never
    );
  });

  it.each([
    { closed: false, tension: 0.5 },
    { closed: true, tension: 0.5 },
    { closed: true, tension: 1 },
  ])(
    'curves a path as Konva does (closed: $closed, tension: $tension)',
    ({ closed, tension }) => {
      const path: CanvasPath = {
        ...base,
        type: 'path',
        points: [0, 30, 20, 0, 60, 10, 70, 50, 30, 60],
        stroke: '#060',
        strokeWidth: 4,
        closed,
        tension,
      };
      const node = CanvasRendererService.createPathNode(path, {});
      const drawn = /d="M \S+ ([^"]*)"/.exec(canvasPathToSvg(path, ''))?.[1];
      // Konva leaves out the end of an open path, which it adds as it draws
      const end = closed ? [] : path.points.slice(-2);
      expectClose(numbersIn(drawn ?? ''), [
        ...(node.getTensionPoints() as number[]),
        ...end,
      ]);
    }
  );

  it.each([
    { points: [0, 0, 60, 0] },
    { points: [0, 0, 40, 30, 60, -20] },
    { points: [0, 0, 30, 30, 30, 30] },
    { points: [20, 0, 20, 4] },
  ])('puts the head of an arrow where Konva does: $points', ({ points }) => {
    const arrow: CanvasShape = {
      ...base,
      type: 'shape',
      shapeType: 'arrow',
      width: 0,
      height: 0,
      points,
      stroke: '#036',
      strokeWidth: 0,
    };
    const node = CanvasRendererService.createShapeNode(arrow, {});
    const { x, y, width, height } = node.getSelfRect();
    expect(canvasObjectBounds(arrow)).toEqual({
      x: expect.closeTo(x) as number,
      y: expect.closeTo(y) as number,
      width: expect.closeTo(width) as number,
      height: expect.closeTo(height) as number,
    });
  });

  it.each([
    { scaleX: 2, scaleY: 0.5, rotation: 0 },
    { scaleX: -2, scaleY: 0.5, rotation: 0 },
    { scaleX: 2, scaleY: -0.5, rotation: 30 },
    { scaleX: -2, scaleY: -0.5, rotation: 200 },
  ])(
    'scales a shadow as Konva does: $scaleX by $scaleY, turned by $rotation',
    placed => {
      const shape: CanvasShape = {
        ...base,
        ...placed,
        type: 'shape',
        shapeType: 'rect',
        width: 40,
        height: 20,
        stroke: '#000',
        strokeWidth: 0,
        shadow: { color: '#000', blur: 10, offsetX: 3, offsetY: 5 },
      };
      const node = CanvasRendererService.createShapeNode(shape, placed);
      // What Konva multiplies a shadow's blur and offset by as it draws
      const scale = node.getAbsoluteScale();
      const shadow = /stdDeviation="(\S+)"\/><feOffset dx="(\S+)" dy="(\S+)"/
        .exec(canvasObjectToSvgElement(shape))
        ?.slice(1)
        .map(Number);
      expectClose(shadow ?? [], [
        (10 * Math.min(Math.abs(scale.x), Math.abs(scale.y))) / 2,
        3 * scale.x,
        5 * scale.y,
      ]);
    }
  );

  it('fades a region with its outline as one, as Konva does with a buffer', () => {
    const region: CanvasPath = {
      ...base,
      type: 'path',
      points: [0, 0, 60, 0, 60, 60],
      stroke: '#060',
      strokeWidth: 4,
      fill: '#cec',
      closed: true,
      tension: 0,
    };
    const node = CanvasRendererService.createPathNode(region, {});
    // Without it, the fill and the shadow show through the outline
    expect(node.perfectDrawEnabled()).toBe(true);
    expect(node).toBeInstanceOf(Konva.Line);
  });
});
