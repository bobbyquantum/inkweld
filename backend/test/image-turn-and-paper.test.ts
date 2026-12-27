/**
 * What becomes of an uploaded image when it is written anew: a photo from a
 * phone has to stand the way every photo app shows it, and the empty parts of
 * a drawing must not turn black.
 */
import { describe, expect, it } from 'bun:test';
import sharp from 'sharp';
import { imageService, readImageSize, readJpegOrientation } from '../src/services/image.service';

/** Blue with a red strip that a viewer sees along the top, stored lying on its side. */
const phonePhoto = async () => {
  const strip = await sharp({ create: { width: 60, height: 200, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  return sharp({ create: { width: 400, height: 200, channels: 3, background: 'blue' } })
    .composite([{ input: strip, left: 0, top: 0 }])
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();
};

const drawing = () =>
  sharp({
    create: { width: 100, height: 160, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .png()
    .toBuffer();

/** Red, green, blue and alpha of the pixel in the middle of the top edge. */
const topOf = async (image: Buffer) => {
  const { width } = await sharp(image).metadata();
  const pixel = { left: Math.floor(width / 2), top: 4, width: 1, height: 1 };
  return [...(await sharp(image).ensureAlpha().extract(pixel).raw().toBuffer())];
};

const copyOf = async (...args: Parameters<typeof imageService.cutOut>) => {
  const copy = await imageService.cutOut(...args);
  if (!copy) throw new Error('no copy was made');
  return copy.data;
};

describe('an image that is written anew', () => {
  it.each([
    ['a cover', (photo: Buffer) => imageService.processCoverImage(photo)],
    ['a background', async (p: Buffer) => (await imageService.processBackground(p)).data],
    ['a banner', async (p: Buffer) => (await imageService.processBanner(p)).data],
    ['a smaller copy', async (p: Buffer) => copyOf(p, null, { width: 100, height: 200 })],
  ])('stands upright as %s', async (_what, write) => {
    const written = await write(await phonePhoto());

    const { width, height, orientation } = await sharp(written).metadata();
    expect(height).toBe(width * 2);
    expect(orientation).toBeUndefined();
    const [red, , blue] = await topOf(written);
    expect(red).toBeGreaterThan(200);
    expect(blue).toBeLessThan(50);
  });

  it('is on white paper as a cover, where it was transparent', async () => {
    const cover = await imageService.processCoverImage(await drawing());

    expect(await topOf(cover)).toEqual([255, 255, 255, 255]);
  });

  it.each([
    ['an avatar', (image: Buffer) => imageService.processAvatar(image)],
    ['a banner', async (image: Buffer) => (await imageService.processBanner(image)).data],
  ])('keeps its transparency as %s', async (_what, write) => {
    const [, , , alpha] = await topOf(await write(await drawing()));

    expect(alpha).toBe(0);
  });
});

describe('how a photo has to be turned', () => {
  /** A JPEG with nothing but the note of a camera, in either order of bytes. */
  const note = (littleEndian: boolean, orientation: number, tag = 0x0112) => {
    const exif = new DataView(new ArrayBuffer(38));
    const words: Array<[number, number]> = [
      [0, littleEndian ? 0x4949 : 0x4d4d],
      [2, 42],
      // Where the first directory is, and its two entries: one more, then this.
      [4 + (littleEndian ? 0 : 2), 8],
      [8, 2],
      [10, 0x0100],
      [22, tag],
      [24, 3],
      [26 + (littleEndian ? 0 : 2), 1],
      [30, orientation],
    ];
    for (const [at, value] of words) exif.setUint16(at, value, littleEndian);
    const content = Buffer.concat([Buffer.from('Exif\0\0'), Buffer.from(exif.buffer)]);
    const length = Buffer.alloc(2);
    length.writeUInt16BE(content.length + 2);
    // After a segment of another kind and some padding, as real files have them.
    const before = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 1, 0xff, 0xff, 0xe1]);
    return Buffer.concat([before, length, content, Buffer.from([0xff, 0xd9])]);
  };

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('is %p in the file, whatever its order of bytes', (turn) => {
    expect(readJpegOrientation(note(true, turn))).toBe(turn);
    expect(readJpegOrientation(note(false, turn))).toBe(turn);
  });

  it('is found in a photo as sharp writes it, whose size is that of the file', async () => {
    const photo = await phonePhoto();
    expect(readJpegOrientation(photo)).toBe(6);
    expect(readImageSize(photo, 'image/jpeg')).toEqual({ width: 400, height: 200 });
    expect(await imageService.readUprightSize(photo)).toEqual({ width: 200, height: 400 });
  });

  it('is not at all, when the file does not say or says nonsense', async () => {
    const plain = await sharp({
      create: { width: 8, height: 8, channels: 3, background: 'red' },
    })
      .jpeg()
      .toBuffer();
    expect(readJpegOrientation(plain)).toBe(1);
    expect(readJpegOrientation(note(true, 0))).toBe(1);
    expect(readJpegOrientation(note(true, 9))).toBe(1);
    expect(readJpegOrientation(note(true, 6, 0x0113))).toBe(1);
  });

  it('gives no trouble when the file ends too early', () => {
    const file = note(false, 6);
    for (let length = 0; length < file.length; length++) {
      expect([1, 6]).toContain(readJpegOrientation(file.subarray(0, length)));
    }
  });
});

describe('a part of a photo', () => {
  it('is cut from the photo as it stands upright', async () => {
    const photo = await phonePhoto();
    // The lower half of the red strip on top, and as much of the blue.
    const part = { x: 50, y: 30, width: 100, height: 60 };
    const cut = await copyOf(photo, part, { width: 50, height: 30 });

    const { width, height, format } = await sharp(cut).metadata();
    expect({ width, height, format }).toEqual({ width: 50, height: 30, format: 'jpeg' });
    const [red, , blue] = await topOf(cut);
    expect(red).toBeGreaterThan(200);
    expect(blue).toBeLessThan(50);
    const [redBelow, , blueBelow] = await topOf(await sharp(cut).flip().toBuffer());
    expect(redBelow).toBeLessThan(50);
    expect(blueBelow).toBeGreaterThan(200);
  });

  it('stays see-through where the image is', async () => {
    const cut = await copyOf(await drawing(), null, { width: 50, height: 80 });
    expect((await sharp(cut).metadata()).format).toBe('png');
    expect((await topOf(cut))[3]).toBe(0);
  });

  it('is nothing of a file that is no image', async () => {
    const text = Buffer.from('this is no image');
    expect(await imageService.cutOut(text, null, { width: 10, height: 10 })).toBeNull();
    expect(await imageService.readUprightSize(text)).toBeNull();
  });
});
