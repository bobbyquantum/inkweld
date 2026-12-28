import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  exifSegment,
  jpegSegment,
  photoBytes,
  photoDataUrl,
  photoFile,
} from '../../../testing/photo';
import {
  dataUrlForEmbedding,
  EMBEDDED_IMAGE_BYTES,
  imageForEmbedding,
  imageForReaders,
} from './publish-image';

const bytesOf = async (image: Blob) => [
  ...new Uint8Array(await image.arrayBuffer()),
];

describe('publish images', () => {
  /** What the browser reads from a file: its size once it is upright. */
  let shown: { width: number; height: number } | null;
  const drawn: { width: number; height: number; type?: string }[] = [];
  const context = { drawImage: vi.fn() };
  const revoke = vi.fn();

  beforeEach(() => {
    shown = { width: 3000, height: 4000 };
    drawn.length = 0;
    vi.stubGlobal(
      'Image',
      class {
        src = '';
        readonly naturalWidth = shown?.width ?? 0;
        readonly naturalHeight = shown?.height ?? 0;
        decode = () =>
          shown ? Promise.resolve() : Promise.reject(new Error('Not an image'));
      }
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as never
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
      function (this: HTMLCanvasElement, done, type) {
        drawn.push({ width: this.width, height: this.height, type });
        done(new Blob(['upright'], { type }));
      }
    );
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:photo-to-draw');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revoke);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  describe('imageForReaders', () => {
    it('takes out what the camera wrote, and keeps the picture', async () => {
      const photo = photoFile('IMG_1.JPG', { orientation: 1, after: 'film' });

      expect(await bytesOf(await imageForReaders(photo))).toEqual(photoBytes());
      expect(drawn).toEqual([]);
    });

    it('gives back an image itself that says nothing', async () => {
      const map = new Blob(['<svg/>'], { type: 'image/svg+xml' });

      expect(await imageForReaders(map)).toBe(map);
    });

    it('draws a photo upright that lies on its side', async () => {
      const photo = photoFile('IMG_1.JPG', { orientation: 6 });

      expect(await (await imageForReaders(photo)).text()).toBe('upright');
      expect(drawn).toEqual([
        { width: 3000, height: 4000, type: 'image/jpeg' },
      ]);
      expect(revoke).toHaveBeenCalledWith('blob:photo-to-draw');
    });

    it('draws it no larger than a phone can', async () => {
      shown = { width: 6048, height: 8064 };
      await imageForReaders(photoFile('IMG_1.JPG', { orientation: 6 }));

      expect(drawn).toEqual([
        { width: 3072, height: 4096, type: 'image/jpeg' },
      ]);
    });

    it('knows a photo whose type was lost', async () => {
      const photo = new Blob([photoFile('', { orientation: 6 })]);
      await imageForReaders(photo);

      expect(drawn).toMatchObject([{ type: 'image/jpeg' }]);
    });

    it('draws one anew that it cannot read', async () => {
      const photo = photoFile('IMG_1.JPG', {
        segments: [[0, 0], exifSegment()],
      });

      expect(await (await imageForReaders(photo)).text()).toBe('upright');
    });

    it('takes out the notes also when the browser cannot draw it', async () => {
      shown = null;
      const note = jpegSegment(0xfe, 'Baker Street');
      const photo = photoFile('IMG_1.JPG', {
        orientation: 6,
        segments: [note],
      });

      const image = await imageForReaders(photo);
      const letters = String.fromCodePoint(...(await bytesOf(image)));
      expect(letters).toContain('Exif');
      expect(letters).not.toMatch(/ACME|Baker Street/);
    });

    it('leaves a file as it is that nobody can read', async () => {
      shown = null;
      const photo = photoFile('IMG_1.JPG', { segments: [[0, 0]] });

      expect(await imageForReaders(photo)).toBe(photo);
    });
  });

  describe('imageForEmbedding', () => {
    const large = (parts?: Parameters<typeof photoFile>[1]) =>
      photoFile('IMG_1.JPG', {
        ...parts,
        pixels: Array.from({ length: EMBEDDED_IMAGE_BYTES }, () => 7),
      });

    it('scales a large image down', async () => {
      const shrunk = new Blob(['smaller'], { type: 'image/jpeg' });
      vi.stubGlobal('createImageBitmap', () =>
        Promise.resolve({ width: 3200, height: 1600, close: vi.fn() })
      );
      vi.stubGlobal(
        'OffscreenCanvas',
        class {
          getContext = () => ({ fillRect: vi.fn(), drawImage: vi.fn() });
          convertToBlob = () => Promise.resolve(shrunk);
        }
      );

      expect(await imageForEmbedding(large())).toBe(shrunk);
      expect(await imageForEmbedding(photoFile('small.jpg'))).not.toBe(shrunk);
    });

    it('takes out what the camera wrote in a small one', async () => {
      const photo = photoFile('IMG_1.JPG', { orientation: 1 });

      expect(await bytesOf(await imageForEmbedding(photo))).toEqual(
        photoBytes()
      );
    });

    it('does so too where the browser cannot scale images', async () => {
      vi.stubGlobal('OffscreenCanvas', undefined);

      const image = await imageForEmbedding(large({ orientation: 1 }));
      expect(await bytesOf(image)).toEqual(await bytesOf(large()));
    });
  });

  describe('dataUrlForEmbedding', () => {
    it('takes out what the camera wrote', async () => {
      const src = photoDataUrl({ orientation: 1, after: 'film' });

      expect(await dataUrlForEmbedding(src)).toBe(photoDataUrl());
    });

    it.each([
      ['has no notes', photoDataUrl()],
      ['is damaged', 'data:image/png;base64,%%%'],
      ['is on another site', 'https://example.com/map.png'],
    ])('leaves an image as it is that %s', async (_, src) => {
      expect(await dataUrlForEmbedding(src)).toBe(src);
    });
  });
});
