import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { parseCanvasContents } from '../src/edit';
import type {
  CanvasFrame,
  CanvasImage,
  CanvasLayer,
  CanvasObject,
  CanvasPath,
  CanvasPin,
  CanvasShape,
  CanvasText,
} from '../src/model';
import { CANVASES_KEY, readCanvasMap } from '../src/storage';
import { readStoredEntries, readStoredEntry } from '../src/stored-values';
import { buildSvgDocument } from '../src/svg';

const LAYER: CanvasLayer = {
  id: 'l',
  name: 'Layer',
  visible: true,
  locked: false,
  opacity: 0.5,
  order: 0,
};

const FRAME: CanvasFrame = {
  id: 'f',
  name: 'Page',
  kind: 'canvas',
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  visible: true,
};

const base = {
  layerId: 'l',
  x: 10,
  y: 20,
  rotation: 30,
  scaleX: 2,
  scaleY: 2,
  visible: true,
  locked: false,
  opacity: 0.5,
  shadow: { color: '#000', blur: 4, offsetX: 2, offsetY: 2, opacity: 0.5 },
  blendMode: 'multiply' as const,
};

const path: CanvasPath = {
  ...base,
  id: 'path',
  type: 'path',
  points: [0, 0, 10, 10, 20, 0],
  stroke: '#060',
  strokeWidth: 2,
  closed: true,
  fill: '#0f0',
  tension: 0.5,
};
const shape: CanvasShape = {
  ...base,
  id: 'rect',
  type: 'shape',
  shapeType: 'rect',
  width: 40,
  height: 20,
  fill: 'linear-gradient(90deg, #f00 0%, #00f 100%)',
  stroke: '#000',
  strokeWidth: 1,
  cornerRadius: 4,
  dash: [4, 2],
};
const text: CanvasText = {
  ...base,
  id: 'text',
  type: 'text',
  text: 'Northreach',
  fontSize: 12,
  fontFamily: 'Lato',
  fontStyle: 'normal',
  fill: '#000',
  width: 100,
  align: 'left',
  lineHeight: 1.5,
  letterSpacing: 1,
  stroke: '#fff',
  strokeWidth: 1,
};
const image: CanvasImage = {
  ...base,
  id: 'image',
  type: 'image',
  src: 'data:image/png;base64,AAAA',
  width: 40,
  height: 20,
  cornerRadius: 4,
};
const pin: CanvasPin = {
  ...base,
  id: 'pin',
  type: 'pin',
  label: 'Town',
  icon: 'place',
  color: '#f00',
};

const OBJECTS: CanvasObject[] = [
  path,
  { ...path, id: 'ink', closed: false, pressures: [0.2, 1, 0.4] },
  shape,
  { ...shape, id: 'ellipse', shapeType: 'ellipse' },
  { ...shape, id: 'polygon', shapeType: 'polygon', points: [0, 0, 9, 0, 9, 9] },
  { ...shape, id: 'line', shapeType: 'line', points: [0, 0, 9, 0] },
  { ...shape, id: 'arrow', shapeType: 'arrow', points: [0, 0, 9, 0] },
  text,
  image,
  pin,
];

describe('readStoredEntry', () => {
  it.each(OBJECTS)('leaves $id as it was', (object) => {
    expect(readStoredEntry(object)).toEqual(object);
  });

  it('leaves what a later version may have added', () => {
    const later = {
      ...pin,
      badge: { shape: 'star', points: '5' },
      size: '2em',
    };
    expect(readStoredEntry(later)).toEqual(later);
  });

  it.each([
    ['a place', { x: '5', y: null }, { x: 0, y: 0 }],
    ['a size', { width: '100%', height: {} }, { width: 0, height: 0 }],
    ['a scale', { scaleX: '2', scaleY: true }, { scaleX: 1, scaleY: 1 }],
    ['an opacity', { opacity: 'half' }, { opacity: 1 }],
    ['the radius of its corners', { cornerRadius: '4' }, {}],
    ['points', { points: 'M0 0' }, { points: [] }],
    ['a point', { points: [0, '0', 1, 1] }, { points: [] }],
    ['dashes', { dash: [4, '2'] }, {}],
    ['pressures', { pressures: 1 }, {}],
    ['a shadow', { shadow: 'soft' }, {}],
    [
      'the blur of a shadow',
      { shadow: { color: '#000', blur: 'big', offsetX: 1, offsetY: 2 } },
      { shadow: { color: '#000', blur: 0, offsetX: 1, offsetY: 2 } },
    ],
  ])('replaces %s that is not a number', (_, stored, read) => {
    expect(readStoredEntry({ id: 'a', ...stored })).toEqual({
      id: 'a',
      ...read,
    });
  });

  it('knows that JSON can hold a number too large to be one', () => {
    const stored = JSON.parse('{"x":1e999,"points":[0,-1e999]}') as unknown;
    expect(readStoredEntry(stored)).toEqual({ x: 0, points: [] });
  });

  it('has words where a canvas shows some', () => {
    const read = (stored: object) => readStoredEntry<CanvasObject>(stored);
    for (const broken of [undefined, null, 42, { a: 1 }]) {
      expect(read({ type: 'pin', label: broken })).toMatchObject({ label: '' });
      expect(read({ type: 'text', text: broken })).toMatchObject({ text: '' });
    }
    expect(read({ type: 'pin' })).toMatchObject({ label: '' });
    expect(read({ type: 'pin', label: 'Town' })).toMatchObject({
      label: 'Town',
    });
    expect(read({ type: 'shape' })).toEqual({ type: 'shape' });
  });

  it('takes a colour called none for no colour, as an SVG does', () => {
    const shadow = { color: 'none', blur: 1, offsetX: 0, offsetY: 0 };
    const stored = { name: 'none', fill: 'none', stroke: 'none', shadow };
    expect(readStoredEntry(stored)).toEqual({
      name: 'none',
      fill: 'transparent',
      stroke: 'transparent',
      shadow: { ...shadow, color: 'transparent' },
    });
  });

  it.each([null, 'text', 7, []])('is null for %j', (stored) => {
    expect(readStoredEntry(stored)).toBeNull();
  });
});

describe('readStoredEntries', () => {
  it('leaves out what is no entry, and keeps the rest', () => {
    expect(readStoredEntries([null, LAYER, 'x', LAYER])).toEqual([
      LAYER,
      LAYER,
    ]);
  });

  it('is empty for what is no list', () => {
    expect(readStoredEntries({ 0: LAYER })).toEqual([]);
    expect(readStoredEntries(undefined)).toEqual([]);
  });
});

describe('a canvas with a script in place of a number', () => {
  const SCRIPT = '0"/><script>alert(1)</script><g x="';

  /** Every version of an entry with the script in one of its fields. */
  function* tampered<T extends object>(entry: T): Generator<T> {
    for (const [key, value] of Object.entries(entry)) {
      yield { ...entry, [key]: SCRIPT };
      if (Array.isArray(value)) {
        yield { ...entry, [key]: [...(value as unknown[]).slice(1), SCRIPT] };
      } else if (typeof value === 'object' && value !== null) {
        for (const inner of tampered(value as object)) {
          yield { ...entry, [key]: inner };
        }
      }
    }
  }

  const svgsOf = (stored: {
    layers: CanvasLayer[];
    objects: CanvasObject[];
    frames: CanvasFrame[];
  }): string[] => {
    const doc = new Y.Doc();
    const canvas = new Y.Map<unknown>();
    doc.getMap(CANVASES_KEY).set('c', canvas);
    canvas.set('layers', JSON.stringify(stored.layers));
    canvas.set('frames', JSON.stringify(stored.frames));
    canvas.set('background', '#ffffff');
    canvas.set(
      'objects',
      new Y.Map(stored.objects.map((o) => [o.id, JSON.stringify(o)])),
    );
    return [readCanvasMap(canvas), parseCanvasContents(JSON.stringify(stored))]
      .filter((contents) => contents !== null)
      .flatMap((contents) => [
        buildSvgDocument(contents),
        buildSvgDocument(contents, contents.frames?.[0]),
      ]);
  };

  it.each(OBJECTS)('has none in the SVG of $id', (object) => {
    for (const changed of tampered(object)) {
      const stored = { layers: [LAYER], objects: [changed], frames: [FRAME] };
      for (const svg of svgsOf(stored)) {
        expect(svg).not.toContain('<script');
        expect(svg).not.toContain('NaN');
      }
    }
  });

  it('has none in the SVG of a layer or a frame', () => {
    for (const layer of tampered(LAYER)) {
      const stored = { layers: [layer], objects: [shape], frames: [FRAME] };
      for (const svg of svgsOf(stored)) expect(svg).not.toContain('<script');
    }
    for (const frame of tampered(FRAME)) {
      const stored = { layers: [LAYER], objects: [shape], frames: [frame] };
      for (const svg of svgsOf(stored)) expect(svg).not.toContain('<script');
    }
  });
});
