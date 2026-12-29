import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { drawImagePart, sizeWithin } from './draw-image-part';

describe('sizeWithin', () => {
  const limit = { width: 2048, height: 4096 };

  it.each([
    ['smaller', 800, 600, 800, 600],
    ['just as large', 2048, 4096, 2048, 4096],
    ['too wide', 4000, 3000, 2048, 1536],
    ['too high', 1000, 8192, 500, 4096],
    ['both', 4096, 16384, 1024, 4096],
    ['a line', 40000, 3, 2048, 1],
  ])('fits an image into the limit: %s', (_, width, height, w, h) => {
    expect(sizeWithin({ width, height }, limit)).toEqual({
      width: w,
      height: h,
    });
  });

  it('knows no limit for the height', () => {
    const page = { width: 2048, height: Infinity };

    expect(sizeWithin({ width: 1000, height: 9000 }, page)).toEqual({
      width: 1000,
      height: 9000,
    });
  });
});

describe('drawImagePart', () => {
  const image = document.createElement('img');
  const part = { x: 10, y: 20, width: 400, height: 300 };
  const context = { drawImage: vi.fn(), imageSmoothingQuality: 'low' };
  let sizeWhenSaved: number[];

  beforeEach(() => {
    context.drawImage.mockReset();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as never
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
      function (this: HTMLCanvasElement, done, type) {
        sizeWhenSaved = [this.width, this.height];
        done(new Blob(['drawn'], { type }));
      }
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('draws the part in the size that is asked for', async () => {
    await drawImagePart(image, part, { width: 200, height: 150 }, 'image/png');

    expect(context.drawImage).toHaveBeenCalledExactlyOnceWith(
      image,
      ...[10, 20, 400, 300],
      ...[0, 0, 200, 150]
    );
    expect(context.imageSmoothingQuality).toBe('high');
    expect(sizeWhenSaved).toEqual([200, 150]);
  });

  it.each([
    ['image/jpeg', 'image/jpeg'],
    ['image/webp', 'image/webp'],
    ['image/png', 'image/png'],
    ['image/gif', 'image/png'],
    ['image/svg+xml', 'image/png'],
    ['', 'image/png'],
  ])('keeps the type of a photo (%s: %s)', async (type, drawnType) => {
    const drawn = await drawImagePart(image, part, part, type);

    expect(drawn?.type).toBe(drawnType);
  });

  it('gives the memory of its canvas back', async () => {
    await drawImagePart(image, part, part, 'image/png');

    const toBlob = vi.mocked(HTMLCanvasElement.prototype.toBlob);
    const canvas = toBlob.mock.contexts[0] as HTMLCanvasElement;
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
  });

  it('says when the browser has no room for the image', async () => {
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(done =>
      done(null)
    );
    expect(await drawImagePart(image, part, part, 'image/png')).toBeNull();

    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    expect(await drawImagePart(image, part, part, 'image/png')).toBeNull();
  });
});
