/**
 * What becomes of an uploaded image when it is written anew: a photo from a
 * phone has to stand the way every photo app shows it, and the empty parts of
 * a drawing must not turn black.
 */
import { describe, expect, it } from 'bun:test';
import sharp from 'sharp';
import { imageService } from '../src/services/image.service';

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

describe('an image that is written anew', () => {
  it.each([
    ['a cover', (photo: Buffer) => imageService.processCoverImage(photo)],
    ['a background', async (p: Buffer) => (await imageService.processBackground(p)).data],
    ['a banner', async (p: Buffer) => (await imageService.processBanner(p)).data],
    ['a PNG of it', async (p: Buffer) => (await imageService.convertToPng(p, 300)) as Buffer],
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
