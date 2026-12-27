import { describe, expect, it } from 'vitest';

import { canvasImageCrop, mayHideImagePart } from '../src/image-crop';
import type { CanvasImage } from '../src/model';

const image: CanvasImage = {
  id: 'i',
  layerId: 'l',
  type: 'image',
  src: 'media:map',
  x: 100,
  y: 100,
  width: 200,
  height: 100,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  visible: true,
  locked: false,
};
/** Two pixels for each canvas unit. */
const file = { width: 400, height: 200 };
const everything = { x: 0, y: 0, width: 1000, height: 1000 };
/** Shows the 50 units on the image's left, and 20 down from its top. */
const corner = { x: 0, y: 0, width: 150, height: 120 };

describe('canvasImageCrop', () => {
  it('leaves an image alone that shows completely', () => {
    expect(canvasImageCrop(image, everything, file)).toBeNull();
    expect(canvasImageCrop(image, { ...image }, file)).toBeNull();
  });

  it('keeps the part in the area, with a pixel to spare', () => {
    const crop = canvasImageCrop(image, corner, file)!;
    expect(crop.source).toEqual({ x: 0, y: 0, width: 101, height: 41 });
    expect(crop.placed).toEqual({ x: 0, y: 0, width: 50.5, height: 20.5 });
    expect(crop.outline).toBe(false);
  });

  it('follows an image that was resized or flipped', () => {
    const flipped = { ...image, x: 300, scaleX: -1 };
    expect(canvasImageCrop(flipped, corner, file)!.source).toEqual({
      x: 299,
      y: 0,
      width: 101,
      height: 41,
    });
    const doubled = { ...image, scaleX: 2, scaleY: 2 };
    expect(canvasImageCrop(doubled, corner, file)!.source).toEqual({
      x: 0,
      y: 0,
      width: 51,
      height: 21,
    });
  });

  it('spares one pixel each way however unevenly the image is stretched', () => {
    const wide = { ...image, x: 0, y: 0, width: 1000, height: 1000, scaleX: 10, scaleY: 0.1 };
    const area = { x: 0, y: 0, width: 10000, height: 50 };
    const crop = canvasImageCrop(wide, area, { width: 1000, height: 1000 })!;
    expect(crop.source).toEqual({ x: 0, y: 0, width: 1000, height: 501 });
    expect(Math.max(...crop.shown.map((p) => p.y))).toBeCloseTo(501);
  });

  it('follows an image that was turned', () => {
    // A quarter turn: the file's left edge is now at the top.
    const turned = { ...image, x: 200, rotation: 90 };
    const crop = canvasImageCrop(turned, { x: 0, y: 0, width: 500, height: 150 }, file)!;
    expect(crop.source).toEqual({ x: 0, y: 0, width: 101, height: 200 });
  });

  it('tells which corners an upright cut of a turned image must not show', () => {
    const turned = { ...image, rotation: 45 };
    const crop = canvasImageCrop(turned, { x: 0, y: 0, width: 150, height: 150 }, file)!;
    const xs = crop.shown.map((p) => p.x);
    expect(new Set(xs.map(Math.round)).size).toBeGreaterThan(2);
  });

  it('cuts what a cover fit hides, even inside the area', () => {
    const square = { width: 400, height: 400 };
    const crop = canvasImageCrop({ ...image, fit: 'cover' }, everything, square)!;
    expect(crop.source).toEqual({ x: 0, y: 100, width: 400, height: 200 });
    expect(crop.placed).toEqual({ x: 0, y: 0, width: 200, height: 100 });
  });

  it('places a contained image in the middle of its box', () => {
    const square = { width: 100, height: 100 };
    const contained: CanvasImage = { ...image, fit: 'contain' };
    expect(canvasImageCrop(contained, everything, square)).toBeNull();
    const left = canvasImageCrop(contained, { ...everything, width: 199 }, square)!;
    expect(left.source).toEqual({ x: 0, y: 0, width: 50, height: 100 });
    expect(left.placed).toEqual({ x: 50, y: 0, width: 50, height: 100 });
  });

  it('keeps the outline of an image with a shadow', () => {
    const shadow = { color: '#000', blur: 4, offsetX: 9, offsetY: 9 };
    const crop = canvasImageCrop({ ...image, shadow }, corner, file)!;
    expect(crop.outline).toBe(true);
    expect(crop.source).toEqual({ x: 0, y: 0, width: 400, height: 200 });
  });

  it('keeps nothing of an image that does not reach the area', () => {
    const crop = canvasImageCrop({ ...image, x: 900 }, corner, file)!;
    expect(crop.source.width).toBe(0);
  });
});

describe('mayHideImagePart', () => {
  it('is false only when the box shows completely and nothing is fitted away', () => {
    expect(mayHideImagePart(image, everything)).toBe(false);
    expect(mayHideImagePart(image, corner)).toBe(true);
    expect(mayHideImagePart({ ...image, fit: 'cover' }, everything)).toBe(true);
  });
});
