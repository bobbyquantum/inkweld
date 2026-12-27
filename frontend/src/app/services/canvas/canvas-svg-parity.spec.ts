/**
 * The canvas is drawn by Konva, an exported SVG by `@inkweld/canvas`, and the
 * two have to look the same. These tests compare what both make of the same
 * object, so an update of Konva that draws something differently fails here.
 */
import {
  canvasObjectBounds,
  canvasObjectToSvgElement,
  canvasPathToSvg,
  layoutCanvasText,
} from '@inkweld/canvas';
import type {
  CanvasPath,
  CanvasPin,
  CanvasShape,
  CanvasText,
} from '@models/canvas.model';
import Konva from 'konva';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeCanvas2dStub } from '../../../testing/canvas-2d-stub';
import { browserTextMeasurer } from '../../pages/project/tabs/canvas/canvas-svg-export';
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
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => makeCanvas2dStub()) as never
    );
  });

  afterEach(() => vi.restoreAllMocks());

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

  describe('lays out text as Konva does', () => {
    /** Measures like a font: narrow and wide letters, pairs that fit closer. */
    function measuringContext() {
      const context = {
        ...makeCanvas2dStub(),
        fontKerning: 'auto',
        measureText: (text: string) => ({
          width:
            Array.from(text).reduce((sum, char) => sum + advance(char), 0) -
            (context.fontKerning === 'none'
              ? 0
              : 3 * (text.match(/A(?=V)|V(?=A)|T(?=o)/g) ?? []).length),
          fontBoundingBoxAscent: 17,
          fontBoundingBoxDescent: 5,
        }),
      };
      return context;
    }

    function advance(char: string): number {
      if (/\p{Default_Ignorable_Code_Point}|\p{M}/u.test(char)) return 0;
      if (/[iljt.,:;!' ]/.test(char)) return 5;
      if (/[\p{Script=Han}\p{Script=Hangul}\p{So}\u3000-\u30FF]/u.test(char)) {
        return 20;
      }
      return /[mwMW]/.test(char) ? 15 : 10;
    }

    beforeEach(() => {
      const context = measuringContext();
      // Konva keeps the context it measures with until this function changes
      vi.spyOn(Konva.Util, 'createCanvasElement').mockReturnValue({
        getContext: () => context,
      } as never);
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
        context as never
      );
    });

    it.each([
      ['words', 'He was a painter of harbours, and she hated every one.'],
      ['hyphens', 'a well-known painter -- of half-forgotten, up-to-date art'],
      [
        'soft hyphens',
        'un\u00ADbe\u00ADliev\u00ADable coun\u00ADter\u00ADfeits',
      ],
      ['zero-width spaces', 'north\u200Bwest/south\u200Beast/upper\u200Btown'],
      ['Chinese', '第3章 她说：“我不会再回来了。”然后离开了（很久）城市。'],
      [
        'Japanese',
        '王が死んだあと、弟が王位を継いだ・々が「だれも」信じなかった。ー',
      ],
      ['Korean', '왕이 죽은 뒤 그의 동생이 왕위를 이었다'],
      ['emoji of several parts', 'a👩‍👩‍👧‍👦b👍🏽c🇬🇧🇩🇪 e\u0301tude'],
      ['several spaces', 'one   two \t three    '],
      ['line breaks of Windows', 'one two\r\n\r\nthree four'],
      ['kerned pairs', 'AVAVAVA To AVAVA ToTo VAVAV'],
      ['a long word', 'Donaudampfschifffahrtsgesellschaft'],
      ['nothing', ''],
    ])('with %s', (_, content) => {
      const measure = browserTextMeasurer();
      for (const letterSpacing of [0, 3]) {
        for (let width = 0; width <= 400; width += 8) {
          const text: CanvasText = {
            ...base,
            type: 'text',
            text: content,
            fontSize: 20,
            fontFamily: 'Source Sans 3, serif',
            fontStyle: 'normal',
            fill: '#000',
            width,
            align: 'left',
            letterSpacing,
          };
          const node = CanvasRendererService.createTextNode(text, {});
          const layout = layoutCanvasText(text, measure!);
          const label = `${width} wide, ${letterSpacing} apart`;
          expect(layout.lines, label).toEqual(
            node.textArr.map(line => ({ text: line.text, width: line.width }))
          );
          expect(layout.width, label).toBe(node.width());
          expect(layout.height, label).toBe(node.height());
        }
      }
    });

    it.each(['Old Harbour Gate', 'Rhûn', '第三の港'])(
      'under the marker of a pin: %s',
      label => {
        const measureText = browserTextMeasurer();
        const pin: CanvasPin = {
          ...base,
          type: 'pin',
          label,
          icon: 'place',
          color: '#f00',
        };
        const group = CanvasRendererService.createPinNode(pin, {});
        const name = group.findOne<Konva.Text>('.pinLabel')!;
        const placed = name.getClientRect({ relativeTo: group });
        const svg = canvasObjectToSvgElement(pin, { measureText });
        const [x, y] = /<text transform="translate\((\S+),(\S+)\)"/
          .exec(svg)!
          .slice(1)
          .map(Number);
        const edge = name.strokeWidth() / 2;
        expectClose([x - edge, y - edge], [placed.x, placed.y]);

        const room = canvasObjectBounds(pin, measureText)!;
        expect(room.y + room.height).toBeCloseTo(placed.y + placed.height);
        expect(room.x).toBeCloseTo(Math.min(placed.x, -15));
        expect(room.width).toBeCloseTo(Math.max(placed.width, 30));
      }
    );
  });
});
