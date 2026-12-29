/**
 * What a render takes of the images on a canvas. The rasteriser decodes them in
 * full, on the server's only thread and into memory that never shrinks, so it
 * should get no more of a photo than the render shows.
 */
import { afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import {
  type CanvasContents,
  type CanvasImage,
  type CanvasRect,
  planCanvasRender,
  type SvgImagePart,
} from '@inkweld/canvas';
import sharp from 'sharp';
import { registerCanvasRenderAssets } from '../src/services/canvas-render/assets';
import { fileCanvasRenderAssets } from '../src/services/canvas-render/assets.file';
import {
  loadCanvasImages,
  MAX_RENDER_DECODED_PIXELS,
  MAX_RENDER_TOTAL_IMAGE_PIXELS,
} from '../src/services/canvas-render/images';
import { loadCanvasFontSet, renderCanvasToPng } from '../src/services/canvas-render/renderer';
import { imageService } from '../src/services/image.service';

const spies: Array<{ mockRestore: () => void }> = [];

afterEach(() => {
  while (spies.length > 0) spies.pop()?.mockRestore();
});

beforeAll(() => {
  registerCanvasRenderAssets(fileCanvasRenderAssets);
});

/** As on Workers. */
const withoutSharp = () =>
  spies.push(
    spyOn(imageService, 'readUprightSize').mockResolvedValue(null),
    spyOn(imageService, 'cutOut').mockResolvedValue(null)
  );

type Colour = [number, number, number];
const RED: Colour = [230, 20, 20];
const GREEN: Colour = [20, 180, 20];
const BLUE: Colour = [20, 20, 230];
const YELLOW: Colour = [230, 220, 20];
const WHITE: Colour = [255, 255, 255];

/** Red and green above blue and yellow, on a photo of this size. */
function colourAt(x: number, y: number, width: number, height: number): Colour {
  if (y < height / 2) return x < width / 2 ? RED : GREEN;
  return x < width / 2 ? BLUE : YELLOW;
}

/** Where a pixel of a file belongs in the photo, going by its EXIF orientation. */
const PLACES: Record<
  number,
  (column: number, row: number, width: number, height: number) => [number, number]
> = {
  1: (column, row) => [column, row],
  2: (column, row, width) => [width - 1 - column, row],
  3: (column, row, width, height) => [width - 1 - column, height - 1 - row],
  4: (column, row, _width, height) => [column, height - 1 - row],
  5: (column, row) => [row, column],
  6: (column, row, width) => [width - 1 - row, column],
  7: (column, row, width, height) => [width - 1 - row, height - 1 - column],
  8: (column, row, _width, height) => [row, height - 1 - column],
};

/** A photo of this size when it stands upright, stored as a camera may do it. */
function photo(width: number, height: number, orientation = 1): Promise<Buffer> {
  const [columns, rows] = orientation < 5 ? [width, height] : [height, width];
  const pixels = Buffer.alloc(columns * rows * 3);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const [x, y] = PLACES[orientation](column, row, width, height);
      pixels.set(colourAt(x, y, width, height), (row * columns + column) * 3);
    }
  }
  return sharp(pixels, { raw: { width: columns, height: rows, channels: 3 } })
    .jpeg({ quality: 100, chromaSubsampling: '4:4:4' })
    .withMetadata({ orientation })
    .toBuffer();
}

const flatPng = (side: number) =>
  sharp({ create: { width: side, height: side, channels: 3, background: '#e61414' } })
    .png()
    .toBuffer();

const SRC = 'media://photo.jpg';

const mediaWith = (file: Buffer) => ({
  read: () => Promise.resolve(file),
  findByMediaId: () => Promise.resolve(null),
  sizeOf: () => Promise.resolve(null),
});

const place = (width: number, height: number, extra: Partial<CanvasImage> = {}): CanvasImage => ({
  id: 'photo',
  layerId: 'layer',
  type: 'image',
  src: SRC,
  x: 0,
  y: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  visible: true,
  locked: false,
  width,
  height,
  ...extra,
});

/** Draw a photo on a white page, with a pixel for each unit of the area. */
async function draw(file: Buffer, object: CanvasImage, region: CanvasRect) {
  const contents: CanvasContents = {
    layers: [{ id: 'layer', name: 'Photos', visible: true, locked: false, opacity: 1, order: 0 }],
    objects: [object],
    frames: [],
    background: '#ffffff',
  };
  const fonts = await loadCanvasFontSet();
  const maxSize = Math.max(region.width, region.height);
  const plan = planCanvasRender(contents, { region, maxSize }, fonts.measure);
  if ('error' in plan) throw new Error(plan.error);
  const { png, warnings } = await renderCanvasToPng(contents, plan, fonts, mediaWith(file));
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    warnings,
    size: [info.width, info.height],
    expectColour(x: number, y: number, colour: Colour) {
      const at = (y * info.width + x) * 3;
      const seen = [...data.subarray(at, at + 3)];
      const off = Math.max(...seen.map((part, i) => Math.abs(part - colour[i])));
      expect({ x, y, seen, off: off > 12 }).toEqual({ x, y, seen, off: false });
    },
  };
}

/** What the rasteriser gets of one photo, and with how many pixels. */
async function embedded(file: Buffer, object: CanvasImage, region: CanvasRect, scale: number) {
  const view = { region, scale };
  const { resolve, warnings } = await loadCanvasImages([object], mediaWith(file), view);
  expect(warnings).toEqual([]);
  const drawn = resolve(SRC, object);
  const href = typeof drawn === 'string' ? drawn : (drawn?.href ?? '');
  const [header, body] = href.split(';base64,');
  const { width, height } = await sharp(Buffer.from(body, 'base64')).metadata();
  return { drawn, type: header.replace('data:', ''), width, height };
}

describe('how many pixels of an image a render decodes', () => {
  const whole = { x: 0, y: 0, width: 300, height: 200 };

  it('is no more than it draws', async () => {
    const file = await photo(1200, 800);
    const small = await embedded(file, place(300, 200), whole, 1);
    expect(small).toMatchObject({ type: 'image/jpeg', width: 300, height: 200 });
    const large = await embedded(file, place(300, 200), whole, 2);
    expect(large).toMatchObject({ width: 600, height: 400 });
    // One that is stretched needs enough for the longer way.
    const stretched = place(300, 200, { x: 600, scaleX: -2 });
    const wide = await embedded(file, stretched, { ...whole, width: 600 }, 1);
    expect(wide).toMatchObject({ width: 600, height: 400 });
  });

  it('is only those of the part that shows', async () => {
    const file = await photo(1200, 800);
    const corner = { x: 225, y: 150, width: 75, height: 50 };
    const { drawn, width, height } = await embedded(file, place(300, 200), corner, 4);
    // A quarter of it each way, and a few pixels to spare at the edges.
    expect(width).toBeWithin(300, 306);
    expect(height).toBeWithin(200, 206);
    const { x, y, width: across, height: down } = drawn as SvgImagePart;
    expect(x).toBeWithin(223.5, 225);
    expect(y).toBeWithin(148.5, 150);
    expect([x + across, y + down]).toEqual([300, 200]);
  });

  it('is what the file has, when that is not many more', async () => {
    const file = await photo(300, 200);
    const asStored = `data:image/jpeg;base64,${file.toString('base64')}`;
    const cut = spyOn(imageService, 'cutOut');
    spies.push(cut);
    // The same size, much larger than it, and a little smaller.
    for (const scale of [1, 4, 0.9]) {
      expect((await embedded(file, place(300, 200), whole, scale)).drawn).toBe(asStored);
    }
    expect(cut).not.toHaveBeenCalled();
  });

  it('keeps what may be see-through a PNG', async () => {
    const clear = { r: 0, g: 0, b: 0, alpha: 0 };
    const file = await sharp({
      create: { width: 1200, height: 800, channels: 4, background: clear },
    })
      .png()
      .toBuffer();
    const { type } = await embedded(file, place(300, 200), whole, 1);
    expect(type).toBe('image/png');
    for (const tried of ['with sharp', 'without']) {
      if (tried === 'without') withoutSharp();
      const { expectColour } = await draw(file, place(300, 200), whole);
      expectColour(150, 100, WHITE);
    }
  });

  it('counts a copy for each place that shows it, up to a limit', async () => {
    const file = await flatPng(2048);
    const fits = MAX_RENDER_TOTAL_IMAGE_PIXELS / 2048 ** 2;
    const view = { region: { x: 0, y: 0, width: 2048, height: 2048 }, scale: 1 };
    const places = Array.from({ length: fits + 1 }, () => place(2048, 2048));

    const enough = await loadCanvasImages(places.slice(1), mediaWith(file), view);
    expect(enough.warnings).toEqual([]);

    const tooMany = await loadCanvasImages(places, mediaWith(file), view);
    expect(tooMany.warnings).toHaveLength(1);
    expect(tooMany.warnings[0]).toContain('past what one render can hold');
    expect(tooMany.resolve(SRC, places[0])).toBeNull();
  });
});

describe('making smaller copies of an image', () => {
  const view = { region: { x: 0, y: 0, width: 1000, height: 1000 }, scale: 1 };

  it('happens once for places that show the same', async () => {
    const cut = spyOn(imageService, 'cutOut');
    spies.push(cut);
    const places = [place(100, 100), place(100, 100, { x: 200, y: 300 }), place(50, 50)];
    const { resolve } = await loadCanvasImages(places, mediaWith(await flatPng(1000)), view);
    expect(cut).toHaveBeenCalledTimes(2);
    expect(resolve(SRC, places[1])).toEqual(resolve(SRC, places[0]));
    expect(resolve(SRC, places[2])).not.toEqual(resolve(SRC, places[0]));
  });

  it('ends once a render has decoded enough', async () => {
    const copy = { data: Buffer.from('a copy'), contentType: 'image/png' };
    const cut = spyOn(imageService, 'cutOut').mockResolvedValue(copy);
    spies.push(cut);
    const fits = Math.floor(MAX_RENDER_DECODED_PIXELS / 4000 ** 2);
    // Each at a size of its own.
    const places = Array.from({ length: fits + 20 }, (_, i) => place(100 + i, 100 + i));
    const media = mediaWith(await flatPng(4000));
    const { resolve, warnings } = await loadCanvasImages(places, media, view);
    expect(cut).toHaveBeenCalledTimes(fits);
    expect(warnings).toEqual([
      `Image ${SRC} is past what one render can hold, so it shows as a grey box.`,
    ]);
    expect(resolve(SRC, places[0])).toBeNull();
  });
});

describe.each(['with sharp', 'without sharp, as on Workers'])('a photo, %s', (how) => {
  const given = () => {
    if (how.startsWith('without')) withoutSharp();
  };

  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    'stands upright when it is stored with the EXIF orientation %p',
    async (orientation) => {
      given();
      // Larger than it is drawn, so that a copy is made.
      const file = await photo(480, 320, orientation);

      const all = await draw(file, place(120, 80), { x: 0, y: 0, width: 120, height: 80 });
      expect(all.warnings).toEqual([]);
      expect(all.size).toEqual([120, 80]);
      all.expectColour(20, 15, RED);
      all.expectColour(100, 15, GREEN);
      all.expectColour(20, 65, BLUE);
      all.expectColour(100, 65, YELLOW);

      // Off the middle, so that a part that is cut in the wrong place shows.
      const close = await draw(file, place(960, 640), { x: 400, y: 280, width: 120, height: 100 });
      close.expectColour(76, 36, RED);
      close.expectColour(84, 36, GREEN);
      close.expectColour(76, 44, BLUE);
      close.expectColour(84, 44, YELLOW);
    }
  );

  it('has its round corners where it is, when it is fitted into its box', async () => {
    given();
    const file = await photo(300, 100);
    const object = place(300, 300, { fit: 'contain', cornerRadius: 40 });
    const { expectColour } = await draw(file, object, { x: 0, y: 0, width: 300, height: 300 });
    // It is 100 high, in the middle of a box of 300.
    expectColour(3, 103, WHITE);
    expectColour(297, 197, WHITE);
    expectColour(3, 145, RED);
    expectColour(50, 103, RED);
  });
});

it('draws as much as there is of a damaged photo', async () => {
  const file = await photo(600, 400);
  const { warnings, expectColour } = await draw(
    file.subarray(0, file.length * 0.7),
    place(150, 100),
    { x: 0, y: 0, width: 150, height: 100 }
  );
  expect(warnings).toEqual([]);
  expectColour(30, 20, RED);
  expectColour(120, 20, GREEN);
});
