import { describe, expect, it, vi } from 'vitest';

import { photoBytes, photoFile } from '../../../testing/photo';
import {
  collectImageSources,
  PdfImageAssets,
  type PreparedImage,
  prepareImageForTypst,
} from './pdf-image-assets';

const png = (): PreparedImage => ({
  bytes: new Uint8Array([1, 2, 3]),
  ext: 'png',
  width: 800,
  height: 600,
});

describe('collectImageSources', () => {
  it('finds image sources in nested content, in order', () => {
    const doc = [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Before' },
          { type: 'image', attrs: { src: 'media:one' } },
        ],
      },
      {
        nodeName: 'blockquote',
        children: [{ nodeName: 'image', attrs: { src: 'media:two' } }],
      },
      { type: 'image', attrs: { src: '' } },
    ];
    expect(collectImageSources(doc)).toEqual(['media:one', 'media:two']);
  });
});

describe('prepareImageForTypst', () => {
  it('keeps the original bytes of a type Typst reads when it cannot re-encode', async () => {
    const blob = new Blob([new Uint8Array([9, 8, 7])], { type: 'image/png' });
    const prepared = await prepareImageForTypst(blob);
    expect(prepared?.ext).toBe('png');
    expect([...(prepared?.bytes ?? [])]).toEqual([9, 8, 7]);
  });

  it('leaves out what a camera wrote when it cannot re-encode', async () => {
    const photo = photoFile('IMG_1.JPG', { orientation: 1, after: 'film' });

    const prepared = await prepareImageForTypst(photo);
    expect([...(prepared?.bytes ?? [])]).toEqual(photoBytes());
  });

  it.each([
    ['its size', '<svg width="120" height="24" viewBox="0 0 9 9"/>', [120, 24]],
    [
      'pixels',
      "<svg xmlns='x'\n height = '24px' width='120.5px'>",
      [120.5, 24],
    ],
    ['a part of the room', '<svg width="100%" height="24">', undefined],
    ['millimetres', '<svg width="210mm" height="297mm">', undefined],
    ['only a shape', '<svg viewBox="0 0 120 24">', undefined],
    [
      'the size of something in it',
      '<svg stroke-width="3"><rect width="5" height="5"/></svg>',
      undefined,
    ],
    ['nothing', 'no drawing', undefined],
  ])('reads from a drawing that gives %s', async (_, svg, size) => {
    const prepared = await prepareImageForTypst(
      new Blob([svg], { type: 'image/svg+xml' })
    );
    expect(prepared?.ext).toBe('svg');
    expect([prepared?.width, prepared?.height]).toEqual(
      size ?? [undefined, undefined]
    );
  });

  it('refuses types Typst cannot read', async () => {
    const blob = new Blob([new Uint8Array([1])], { type: 'image/x-unknown' });
    expect(await prepareImageForTypst(blob)).toBeNull();
  });
});

describe('PdfImageAssets', () => {
  it('maps each media image once and returns its virtual path', async () => {
    const loadMedia = vi
      .fn()
      .mockResolvedValue(new Blob(['x'], { type: 'image/png' }));
    const mapShadow = vi.fn().mockResolvedValue(undefined);
    const assets = new PdfImageAssets(loadMedia, mapShadow, () =>
      Promise.resolve(png())
    );

    const first = await assets.register('media://portrait.png');
    const again = await assets.register('media://portrait.png');

    expect(first).toEqual({
      path: '/images/img-1.png',
      width: 800,
      height: 600,
    });
    expect(again).toBe(first);
    expect(loadMedia).toHaveBeenCalledTimes(1);
    expect(loadMedia).toHaveBeenCalledWith('portrait');
    expect(mapShadow).toHaveBeenCalledWith('/images/img-1.png', png().bytes);
  });

  it('gives distinct images distinct paths', async () => {
    const assets = new PdfImageAssets(
      () => Promise.resolve(new Blob(['x'], { type: 'image/png' })),
      () => Promise.resolve(),
      () => Promise.resolve(png())
    );
    const a = await assets.register('media:a');
    const b = await assets.register('media:b');
    expect(a?.path).not.toBe(b?.path);
  });

  it('resolves to null for missing media, foreign URLs and load errors', async () => {
    const mapShadow = vi.fn();
    const assets = new PdfImageAssets(
      id =>
        id === 'broken'
          ? Promise.reject(new Error('storage error'))
          : Promise.resolve(null),
      mapShadow,
      () => Promise.resolve(png())
    );

    expect(await assets.register('media:missing')).toBeNull();
    expect(await assets.register('media:broken')).toBeNull();
    expect(await assets.register('https://example.com/a.png')).toBeNull();
    expect(await assets.register(undefined)).toBeNull();
    expect(mapShadow).not.toHaveBeenCalled();
  });

  it('skips images that cannot be prepared for Typst', async () => {
    const mapShadow = vi.fn();
    const assets = new PdfImageAssets(
      () => Promise.resolve(new Blob(['x'], { type: 'image/x-unknown' })),
      mapShadow,
      () => Promise.resolve(null)
    );
    expect(await assets.register('media:odd')).toBeNull();
    expect(mapShadow).not.toHaveBeenCalled();
  });
});
