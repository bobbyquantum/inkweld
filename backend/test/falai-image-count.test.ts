import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { splitImageCount } from '../src/services/image-providers/falai-image-count';

describe('splitImageCount', () => {
  /** The fields of the models that Fal.ai has, by their names. */
  let catalogue: Record<string, object>;
  let fetchSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    catalogue = {};
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(((address: string) => {
      const id = new URL(address).searchParams.get('endpoint_id') ?? '';
      const model = {
        endpoint_id: id,
        openapi: { components: { schemas: { Input: { properties: catalogue[id] } } } },
      };
      const models = catalogue[id] ? [model] : [];
      return Promise.resolve(Response.json({ models, has_more: false, next_cursor: null }));
    }) as never);
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it.each<[string, object, number, number[]]>([
    ['makes one', {}, 4, [1, 1, 1, 1]],
    ['makes four', { num_images: { type: 'integer', minimum: 1, maximum: 4 } }, 4, [4]],
    ['makes four, and is asked for two', { num_images: { maximum: 4 } }, 2, [2]],
    ['makes three', { num_images: { maximum: 3 } }, 4, [3, 1]],
    ['names no limit', { num_images: { type: 'integer' } }, 4, [4]],
  ])('splits the images for a model that %s', async (what, fields, count, requests) => {
    const model = `test/${what}`;
    catalogue[model] = { prompt: {}, ...fields };

    expect(await splitImageCount(count, model)).toEqual(requests);
  });

  it('asks about a model once, and not at all for a single image', async () => {
    catalogue['test/asked-once'] = { prompt: {} };

    expect(await splitImageCount(1, 'test/asked-once')).toEqual([1]);
    expect(fetchSpy).not.toHaveBeenCalled();

    await splitImageCount(4, 'test/asked-once');
    expect(await splitImageCount(2, 'test/asked-once')).toEqual([1, 1]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('asks for all at once when Fal.ai says nothing about the model, and looks again next time', async () => {
    expect(await splitImageCount(4, 'test/unknown')).toEqual([4]);
    fetchSpy.mockRejectedValueOnce(new Error('No connection'));
    expect(await splitImageCount(4, 'test/unknown')).toEqual([4]);

    catalogue['test/unknown'] = { prompt: {} };
    expect(await splitImageCount(4, 'test/unknown')).toEqual([1, 1, 1, 1]);
  });
});
