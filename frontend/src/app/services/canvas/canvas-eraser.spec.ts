import type {
  CanvasImage,
  CanvasObject,
  CanvasPath,
  CanvasPin,
  CanvasShape,
  CanvasText,
} from '@inkweld/canvas';
import { describe, expect, it } from 'vitest';

import {
  type CanvasPoint,
  hidesWhatIsBelow,
  isOnArea,
  objectOutline,
  wipeTouches,
} from './canvas-eraser';

const base = {
  id: 'o1',
  layerId: 'L1',
  x: 0,
  y: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  visible: true,
  locked: false,
};

const path = (extra: Partial<CanvasPath> = {}): CanvasPath => ({
  ...base,
  type: 'path',
  points: [0, 0, 100, 0],
  stroke: '#000',
  strokeWidth: 4,
  closed: false,
  tension: 0,
  ...extra,
});

/** 200 wide and 100 high, unless told otherwise. */
const shape = (extra: Partial<CanvasShape> = {}): CanvasShape => ({
  ...base,
  type: 'shape',
  shapeType: 'rect',
  width: 200,
  height: 100,
  stroke: '#000',
  strokeWidth: 4,
  ...extra,
});

/** Without fonts at hand a letter is as wide as half its height. */
const text = (extra: Partial<CanvasText> = {}): CanvasText => ({
  ...base,
  type: 'text',
  text: 'Rivendell',
  fontSize: 20,
  fontFamily: 'Arial',
  fontStyle: 'normal',
  fill: '#000',
  width: 0,
  align: 'left',
  ...extra,
});

const image = (extra: Partial<CanvasImage> = {}): CanvasImage => ({
  ...base,
  type: 'image',
  src: 'media://map',
  width: 200,
  height: 100,
  ...extra,
});

const pin: CanvasPin = {
  ...base,
  type: 'pin',
  label: 'Bree',
  icon: 'place',
  color: '#f00',
};

/** Two sides of a box and the way back between them. */
const corner = [0, 0, 100, 0, 100, 100];
/** Half of a box. */
const half = [0, 0, 100, 0, 0, 100];

const filled = shape({ fill: '#fff' });
const arrow = shape({ shapeType: 'arrow', points: [0, 0, 200, 100] });
const flatArrow = shape({ shapeType: 'arrow', points: [0, 0, 200, 0] });
const flatLine = shape({ shapeType: 'line', points: [0, 0, 200, 0] });
const ellipse = shape({ shapeType: 'ellipse' });
const disc = shape({ shapeType: 'ellipse', fill: '#fff' });
const region = shape({ shapeType: 'polygon', points: half });
const land = shape({ shapeType: 'polygon', points: half, fill: '#fff' });

interface WipeOptions {
  radius?: number;
  to?: [number, number];
  isHidden?: (spot: CanvasPoint) => boolean;
}

/** A wipe that stays where it is, unless it goes on `to` another place. */
function touches(
  obj: CanvasObject,
  [x, y]: [number, number],
  { radius = 5, to = [x, y], isHidden }: WipeOptions = {}
): boolean {
  const wipe = { from: { x, y }, to: { x: to[0], y: to[1] }, radius };
  return wipeTouches(wipe, objectOutline(obj), isHidden);
}

type Case = [string, CanvasObject, [number, number]];

describe('wipeTouches', () => {
  it.each<Case>([
    ['a stroke at its end', path(), [105, 0]],
    ['a stroke at half its width', path(), [50, 6.9]],
    ['a dot', path({ points: [10, 10, 10, 10] }), [16, 10]],
    ['a dot of one point', path({ points: [10, 10] }), [16, 10]],
    [
      'the side that closes a path',
      path({ closed: true, points: corner }),
      [50, 50],
    ],
    ['the edge of a border', shape(), [200, 50]],
    ['an arrow on its line', arrow, [100, 50]],
    ['the head of an arrow', flatArrow, [190, 11.5]],
    ['a line that only has a width', shape({ shapeType: 'line' }), [150, 0]],
    ['an ellipse at its edge', ellipse, [0, -50]],
    ['a region at its last side', region, [0, 50]],
  ])('touches %s', (_what, obj, place) => {
    expect(touches(obj, place)).toBe(true);
  });

  it.each<Case>([
    ['past the end of a stroke', path(), [108, 0]],
    ['beside a stroke', path(), [50, 7.1]],
    ['beside a dot', path({ points: [10, 10] }), [18, 10]],
    ['between the ends of an open path', path({ points: corner }), [50, 50]],
    ['inside a border', shape(), [100, 50]],
    ['inside a filled shape', filled, [100, 50]],
    ['in the box of an arrow', arrow, [160, 20]],
    ['where a line would have a head', flatLine, [190, 11.5]],
    ['in the corner of the box of an ellipse', ellipse, [-95, -45]],
    ['in the middle of an ellipse', disc, [0, 0]],
    ['in the box of a region', region, [90, 90]],
    ['a region without corners', shape({ shapeType: 'polygon' }), [0, 0]],
    ['a picture, not at its edge either', image(), [0, 50]],
    ['a pin', pin, [0, 0]],
  ])('touches nothing %s', (_what, obj, place) => {
    expect(touches(obj, place)).toBe(false);
  });

  it('touches what lies between two places, however far they are apart', () => {
    expect(touches(path(), [50, -300], { to: [60, 400] })).toBe(true);
    expect(touches(path(), [150, -300], { to: [160, 400] })).toBe(false);
    // Along the line, not across it
    expect(touches(path(), [-300, 3], { to: [400, 3] })).toBe(true);
    expect(touches(path(), [-300, 9], { to: [400, 9] })).toBe(false);
  });

  it('follows the curve of a smoothed path', () => {
    const river = path({ points: [0, 0, 100, 100, 200, 0], tension: 1 });
    expect(touches(river, [25, 75])).toBe(true);
    expect(touches(river, [50, 50])).toBe(false);
    // Ink of changing width takes the same curves
    const ink = { ...river, pressures: [1, 1, 1] };
    expect(touches(ink, [25, 75])).toBe(true);
    expect(touches(ink, [50, 50])).toBe(false);
  });

  const right = { width: 400, align: 'right' } as const;
  const center = { width: 400, align: 'center' } as const;
  const rows = { text: 'A long name\n\nBree' };

  it.each<[string, Partial<CanvasText>, [number, number]]>([
    ['on its letters', {}, [45, 10]],
    ['at the right of its box', right, [350, 10]],
    ['in the middle of its box', center, [200, 10]],
    ['in its last line', rows, [20, 50]],
    ['of one letter', { text: 'I' }, [5, 10]],
  ])('touches a text %s', (_what, extra, place) => {
    expect(touches(text(extra), place, { radius: 4 })).toBe(true);
  });

  it.each<[string, Partial<CanvasText>, [number, number]]>([
    ['past its last letter', {}, [97, 10]],
    ['below it', {}, [45, 26]],
    ['in the empty part of its box', right, [100, 10]],
    ['on either side of its middle', center, [300, 10]],
    ['beside its last line', rows, [70, 50]],
    ['in an empty line', rows, [20, 30]],
  ])('touches nothing of a text %s', (_what, extra, place) => {
    expect(touches(text(extra), place, { radius: 4 })).toBe(false);
  });

  it('finds an object that was moved, turned, flipped and pulled larger', () => {
    const turned = shape({ x: 500, y: 300, rotation: 90 });
    expect(touches(turned, [500, 400])).toBe(true);
    expect(touches(turned, [450, 500])).toBe(true);
    expect(touches(turned, [600, 300])).toBe(false);

    const large = shape({ x: 500, y: 300, scaleX: -2, scaleY: 3 });
    expect(touches(large, [100, 450])).toBe(true);
    expect(touches(large, [300, 600])).toBe(true);
    expect(touches(large, [900, 450])).toBe(false);
    // Its lines are thicker as well: twice at its sides, more at its top
    expect(touches(large, [91.5, 450])).toBe(true);
    expect(touches(large, [90.5, 450])).toBe(false);
    expect(touches(large, [300, 609.5])).toBe(true);
    expect(touches(large, [300, 611.5])).toBe(false);
  });

  it('leaves out the spots that cannot be seen', () => {
    const isHidden = (spot: CanvasPoint) => spot.x > 50;
    expect(touches(path(), [30, 0], { isHidden })).toBe(true);
    expect(touches(path(), [30, 0], { to: [80, 0], isHidden })).toBe(true);
    expect(touches(path(), [80, 0], { isHidden })).toBe(false);
    expect(touches(path(), [80, -99], { to: [80, 99], isHidden })).toBe(false);
  });
});

describe('isOnArea', () => {
  const inArea = (obj: CanvasObject, x: number, y: number) =>
    isOnArea({ x, y }, objectOutline(obj));

  it.each<Case>([
    ['a filled rectangle', filled, [100, 50]],
    ['a filled ellipse', disc, [-60, -30]],
    ['a filled region', land, [30, 30]],
    [
      'a filled path',
      path({ closed: true, fill: '#fff', points: half }),
      [30, 30],
    ],
    ['a picture', image({ x: 50 }), [240, 50]],
  ])('is true inside %s', (_what, obj, [x, y]) => {
    expect(inArea(obj, x, y)).toBe(true);
  });

  it.each<Case>([
    ['beside a filled rectangle', filled, [201, 50]],
    ['in the corner of the box of an ellipse', disc, [-90, -45]],
    ['in the other half of the box of a region', land, [60, 60]],
    ['beside a picture', image({ x: 50 }), [40, 50]],
    ['in a border', shape(), [100, 50]],
    [
      'in the border of an assistant',
      shape({ fill: 'transparent' }),
      [100, 50],
    ],
    ['in a path that is open', path({ fill: '#fff', points: half }), [30, 30]],
    ['on an arrow', shape({ shapeType: 'arrow', fill: '#000' }), [100, 0]],
    ['on a text', text(), [45, 10]],
  ])('is false %s', (_what, obj, [x, y]) => {
    expect(inArea(obj, x, y)).toBe(false);
  });

  it('counts the middle of a star, which is painted', () => {
    const points = [0, 1, 2, 3, 4].flatMap(i => {
      const angle = (i * 4 * Math.PI) / 5;
      return [Math.sin(angle) * 100, -Math.cos(angle) * 100];
    });
    const star = shape({ shapeType: 'polygon', fill: '#ff0', points });
    expect(inArea(star, 0, 0)).toBe(true);
    // Between two of its tips
    expect(inArea(star, 0, 90)).toBe(false);
  });
});

describe('hidesWhatIsBelow', () => {
  const layer = { opacity: 1 };

  it.each<[string, CanvasObject]>([
    ['a colour', shape({ fill: '#336699' })],
    ['a filled path', path({ fill: 'white' })],
    [
      'a gradient',
      shape({ fill: 'linear-gradient(90deg, #fff 0%, #000 100%)' }),
    ],
  ])('is true of %s', (_what, obj) => {
    expect(hidesWhatIsBelow(obj, layer)).toBe(true);
    expect(hidesWhatIsBelow(obj, { opacity: 0.5 })).toBe(false);
  });

  it.each<[string, CanvasObject]>([
    ['a border', shape()],
    ['a colour that lets some through', shape({ fill: '#33669980' })],
    ['a faded object', shape({ fill: '#336699', opacity: 0.9 })],
    [
      'an object that is mixed with what is below',
      shape({ fill: '#336699', blendMode: 'multiply' }),
    ],
    [
      'a gradient that ends in nothing',
      shape({ fill: 'linear-gradient(90deg, #fff 0%, rgba(0, 0, 0, 0) 100%)' }),
    ],
    ['a gradient that cannot be read', shape({ fill: 'linear-gradient(' })],
    ['a picture, which may have holes', image()],
    ['a text', text()],
  ])('is false of %s', (_what, obj) => {
    expect(hidesWhatIsBelow(obj, layer)).toBe(false);
  });
});
