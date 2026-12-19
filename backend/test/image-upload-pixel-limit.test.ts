/**
 * Avatars and covers are capped at 10 MB on the wire, but a flat-colour PNG of
 * a few hundred kilobytes can decode to a gigabyte. They are refused by pixel
 * count before anything decodes them.
 */
import { describe, it, expect } from 'bun:test';
import sharp from 'sharp';
import { imageService, MAX_IMAGE_INPUT_PIXELS } from '../src/services/image.service';

const flatPng = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#336699' } })
    .png({ compressionLevel: 9 })
    .toBuffer();

// Just over the cap, yet small on the wire.
const OVER = { width: 8000, height: Math.ceil(MAX_IMAGE_INPUT_PIXELS / 8000) + 1 };

describe('avatar and cover pixel limit', () => {
  it('refuses an image over the cap that is well under the byte cap', async () => {
    const png = await flatPng(OVER.width, OVER.height);
    expect(png.length).toBeLessThan(10 * 1024 * 1024);
    expect(await imageService.validateImage(png)).toEqual({
      valid: false,
      error: 'Image too large (max 40 megapixels)',
    });
  });

  it('accepts an ordinary photo-sized image', async () => {
    expect(await imageService.validateImage(await flatPng(4000, 3000))).toEqual({ valid: true });
  });

  it('will not decode an image over the cap when processing an avatar or cover', async () => {
    const png = await flatPng(OVER.width, OVER.height);
    await expect(imageService.processAvatar(png)).rejects.toThrow(/pixel limit/);
    await expect(imageService.processCoverImage(png)).rejects.toThrow(/pixel limit/);
  });

  it('still resizes an avatar', async () => {
    const avatar = await imageService.processAvatar(await flatPng(300, 300));
    expect(await sharp(avatar).metadata()).toMatchObject({ width: 200, height: 200 });
  });
});

describe('loading sharp', () => {
  it('validates uploads that arrive while sharp is still loading', async () => {
    // A fresh copy of the module, so sharp has not been loaded yet.
    const fresh = (await import(
      `../src/services/image.service.ts?fresh=${Date.now()}`
    )) as typeof import('../src/services/image.service');
    const png = await flatPng(OVER.width, OVER.height);
    const results = await Promise.all([
      fresh.imageService.validateImage(png),
      fresh.imageService.validateImage(png),
      fresh.imageService.validateImage(png),
    ]);
    for (const result of results) expect(result.valid).toBe(false);
  });
});
