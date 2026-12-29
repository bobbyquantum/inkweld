/**
 * Loading the images of elements that go along with a prompt.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import sharp from 'sharp';
import * as Y from 'yjs';
import { BadRequestError } from '../src/errors';
import { registerCanvasRenderAssets } from '../src/services/canvas-render/assets';
import { fileCanvasRenderAssets } from '../src/services/canvas-render/assets.file';
import { imageService, sniffImageType } from '../src/services/image.service';
import { yjsService } from '../src/services/yjs.service';
import type { StorageService } from '../src/services/storage.service';
import type { WorldbuildingContext } from '../src/types/image-generation';
import { loadReferenceImages } from '../src/utils/reference-image-loader';

/** A picture with a red left third, so that a turned one is noticed. */
async function picture(
  format: 'png' | 'jpeg' | 'webp' | 'gif' | 'avif',
  { width = 30, height = 20, orientation = 1 } = {}
): Promise<Buffer> {
  const third = Math.round(width / 3);
  const red = { width: third, height, channels: 3 as const, background: '#ff0000' };
  const image = sharp({ create: { width, height, channels: 3, background: '#0000ff' } })
    .composite([{ input: { create: red }, left: 0, top: 0 }])
    [format]();
  return (orientation === 1 ? image : image.withMetadata({ orientation })).toBuffer();
}

describe('loadReferenceImages', () => {
  let files: Map<string, Buffer>;
  let opened: string[];
  const spies: ReturnType<typeof spyOn>[] = [];

  /** The addresses that the elements keep their images at, by element. */
  const images = new Map<string, unknown>();

  const storage = {
    projectFileExists: (_user: string, _slug: string, name: string) =>
      Promise.resolve(files.has(name)),
    readProjectFile: (_user: string, _slug: string, name: string) =>
      Promise.resolve(files.get(name) ?? null),
    listProjectFiles: (_user: string, _slug: string, prefix = '') =>
      Promise.resolve(
        [...files.keys()]
          .filter((name) => name.startsWith(prefix))
          .map((filename) => ({ filename }))
      ),
  } as unknown as StorageService;

  const element = (elementId: string, name = elementId): WorldbuildingContext => ({
    elementId,
    name,
    type: 'Character',
    role: 'reference',
    data: {},
  });

  const load = (
    elements: WorldbuildingContext[],
    rules: { count?: number; maxEdge?: number } = {}
  ) =>
    loadReferenceImages({ storage, runtime: {}, username: 'ann', slug: 'novel' }, elements, {
      count: 16,
      ...rules,
    });

  /** Load the image of one element that keeps it at this address. */
  async function loadAt(address: unknown, rules?: { maxEdge?: number }) {
    images.set('elara', address);
    const [image] = await load([element('elara', 'Elara')], rules);
    return image;
  }

  const sizeOf = async (data: string) => {
    const { width, height, orientation } = await sharp(Buffer.from(data, 'base64')).metadata();
    return { width, height, orientation };
  };

  const withoutSharp = () =>
    spies.push(
      spyOn(imageService, 'readUprightSize').mockResolvedValue(null),
      spyOn(imageService, 'cutOut').mockResolvedValue(null)
    );

  beforeAll(() => {
    registerCanvasRenderAssets(fileCanvasRenderAssets);
  });

  beforeEach(() => {
    files = new Map();
    opened = [];
    images.clear();
    spies.push(
      spyOn(yjsService, 'getDocument').mockImplementation(((id: string) => {
        opened.push(id);
        const doc = new Y.Doc();
        const address = images.get(/([^:]+)\/$/.exec(id)?.[1] ?? '');
        if (address !== undefined) doc.getMap('identity').set('image', address);
        return Promise.resolve({ doc });
      }) as never)
    );
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  it('reads the images in the order of the elements', async () => {
    files.set('elara.png', await picture('png'));
    files.set('theron.jpg', await picture('jpeg'));
    images.set('elara', 'media://elara.png');
    images.set('theron', 'media://theron.jpg');

    const loaded = await load([element('theron', 'Theron'), element('elara', 'Elara')]);

    // y-websocket names a document with a slash at the end
    expect(opened).toEqual(['ann:novel:theron/', 'ann:novel:elara/']);
    expect(loaded).toEqual([
      {
        name: 'Theron',
        type: 'Character',
        mimeType: 'image/jpeg',
        data: files.get('theron.jpg')?.toString('base64') ?? '',
        source: 'media://theron.jpg',
      },
      {
        name: 'Elara',
        type: 'Character',
        mimeType: 'image/png',
        data: files.get('elara.png')?.toString('base64') ?? '',
        source: 'media://elara.png',
      },
    ]);
  });

  it('finds a file that is named without its ending, as in the demo project', async () => {
    files.set('img-elara-2.jpg', await picture('png'));
    files.set('img-elara.jpg', await picture('jpeg'));

    const { data, source } = await loadAt('media://img-elara');
    expect(data).toBe(files.get('img-elara.jpg')?.toString('base64') ?? '');
    expect(source).toBe('media://img-elara');
  });

  it('reads an image that is written into its element, and keeps it out of the log', async () => {
    const jpeg = (await picture('jpeg')).toString('base64');

    const { data, mimeType, source } = await loadAt(`data:image/jpeg;base64,${jpeg}`);
    expect({ data, mimeType }).toEqual({ data: jpeg, mimeType: 'image/jpeg' });
    expect(source).toBe('data:image/jpeg;base64,[inline-image]');
  });

  describe.each([
    ['with sharp', () => {}, 2048],
    ['on Workers, without it', withoutSharp, 1024],
  ])('%s', (_, prepare, edge) => {
    it('sends a WebP as it is', async () => {
      prepare();
      files.set('elara.webp', await picture('webp'));
      const { data, mimeType } = await loadAt('media://elara.webp');
      expect(mimeType).toBe('image/webp');
      expect(data).toBe(files.get('elara.webp')?.toString('base64') ?? '');
    });

    it('makes a large photo smaller', async () => {
      prepare();
      files.set('elara.jpg', await picture('jpeg', { width: 4000, height: 3000 }));
      const { data } = await loadAt('media://elara.jpg');
      expect(await sizeOf(data)).toMatchObject({ width: edge, height: edge * 0.75 });
    });

    it('sets a photo upright that lies on its side', async () => {
      prepare();
      files.set('elara.jpg', await picture('jpeg', { width: 60, height: 30, orientation: 6 }));
      const { data } = await loadAt('media://elara.jpg');
      const upright = sharp(Buffer.from(data, 'base64'));
      const { data: pixels, info } = await upright.raw().toBuffer({ resolveWithObject: true });
      expect(info).toMatchObject({ width: 30, height: 60 });
      // The left third is on top now
      expect(pixels[0]).toBeGreaterThan(200);
      expect(pixels[pixels.length - info.channels]).toBeLessThan(50);
    });

    it('keeps below the size that a service asks for, whichever side is longer', async () => {
      prepare();
      files.set('wide.png', await picture('png', { width: 1537, height: 1023 }));
      files.set('tall.png', await picture('png', { width: 1023, height: 1537 }));
      files.set('small.png', await picture('png', { width: 511, height: 300 }));

      const wide = await loadAt('media://wide.png', { maxEdge: 511 });
      expect(await sizeOf(wide.data)).toMatchObject({ width: 511, height: 340 });
      const tall = await loadAt('media://tall.png', { maxEdge: 511 });
      expect(await sizeOf(tall.data)).toMatchObject({ width: 340, height: 511 });
      const small = await loadAt('media://small.png', { maxEdge: 511 });
      expect(small.data).toBe(files.get('small.png')?.toString('base64') ?? '');
    });

    it('turns a GIF into something that every service reads', async () => {
      prepare();
      files.set('elara.gif', await picture('gif'));
      const { data, mimeType } = await loadAt('media://elara.gif');
      expect(['image/png', 'image/jpeg', 'image/webp']).toContain(mimeType);
      expect(sniffImageType(Buffer.from(data, 'base64'))).toBe(mimeType);
    });
  });

  it('turns an AVIF into something that every service reads', async () => {
    files.set('elara.avif', await picture('avif'));
    const { data, mimeType } = await loadAt('media://elara.avif');
    expect(sniffImageType(Buffer.from(data, 'base64'))).toBe(mimeType);
    expect(mimeType).not.toBe('image/avif');
  });

  describe('what cannot go along', () => {
    const refusal = async (address: unknown, rules?: { maxEdge?: number }): Promise<string> => {
      const failure = await loadAt(address, rules).then(
        () => 'nothing',
        (error: unknown) => error
      );
      expect(failure).toBeInstanceOf(BadRequestError);
      return (failure as Error).message;
    };

    it.each([
      ['an element without an image', undefined],
      ['an image that has not arrived', 'media://not-yet.png'],
      ['a name that leads out of the project', 'media://../other/secret.png'],
      ['text that is no address', 'data:image/png,plain'],
      ['something that is no text', 7],
    ])('is %s', async (_, address) => {
      expect(await refusal(address)).toStartWith(`The image of "Elara" isn't on the server.`);
    });

    it('is an image on another website, which nobody can make the server fetch', async () => {
      const fetching = spyOn(globalThis, 'fetch');
      spies.push(fetching);
      expect(await refusal('https://example.com/elara.png')).toStartWith(
        'The image of "Elara" is on another website'
      );
      expect(fetching).not.toHaveBeenCalled();
    });

    it('is a file that is no image', async () => {
      files.set('elara.png', Buffer.from('<html>Not found</html>'));
      expect(await refusal('media://elara.png')).toStartWith(
        `The image of "Elara" can't be sent to this model`
      );
    });

    it('is a WebP that is too large for the service, where nothing can make it smaller', async () => {
      withoutSharp();
      files.set('elara.webp', await picture('webp', { width: 800, height: 600 }));
      expect(await refusal('media://elara.webp', { maxEdge: 511 })).toStartWith(
        `The image of "Elara" can't be sent to this model`
      );
      // Without such a limit it goes as it is
      expect((await loadAt('media://elara.webp')).mimeType).toBe('image/webp');
    });

    it.each([
      [1, 'This model accepts only 1 reference image. Switch the others off.'],
      [2, 'This model accepts only 2 reference images. Switch the others off.'],
    ])('are more than %i, where a model takes no more', async (count, message) => {
      const elements = ['a', 'b', 'c'].map((id) => element(id));
      await expect(load(elements, { count })).rejects.toThrow(message);
      expect(opened).toEqual([]);
    });
  });
});
