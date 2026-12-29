import { describe, it, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { fal } from '@fal-ai/client';
import { applyProfileOptions } from '../src/services/image-providers/base-provider';
import { FalAiImageProvider } from '../src/services/image-providers/falai-provider';
import { TEST_API_KEYS } from './test-credentials';

describe('FalAiImageProvider', () => {
  let provider: FalAiImageProvider;

  beforeEach(() => {
    provider = new FalAiImageProvider();
  });

  describe('isAvailable', () => {
    it('should return false when not configured', () => {
      expect(provider.isAvailable()).toBe(false);
    });

    it('should return true when configured with API key and enabled', () => {
      provider.configure({ apiKey: TEST_API_KEYS.GENERIC, enabled: true });
      expect(provider.isAvailable()).toBe(true);
    });

    it('should return false when API key set but not enabled', () => {
      provider.configure({ apiKey: TEST_API_KEYS.GENERIC, enabled: false });
      expect(provider.isAvailable()).toBe(false);
    });
  });

  describe('configure', () => {
    it('should configure with custom models', () => {
      const customModels = [{ id: 'custom/model', name: 'Custom Model' }];
      provider.configure({
        apiKey: TEST_API_KEYS.GENERIC,
        enabled: true,
        models: customModels,
      });
      const models = provider.getModels();
      expect(models).toHaveLength(1);
      expect(models[0].id).toBe('custom/model');
    });
  });

  describe('getModels', () => {
    it('should return default models when not configured', () => {
      const models = provider.getModels();
      expect(models.length).toBeGreaterThan(0);
      // Check that default models include FLUX 2 Pro, GPT Image 2.6, and Nano Banana Pro
      const modelIds = models.map((m) => m.id);
      expect(modelIds).toContain('fal-ai/flux-2-pro');
      expect(modelIds).toContain('openai/gpt-image-2.6/flare/text-to-image');
      expect(modelIds).toContain('fal-ai/nano-banana-pro');
    });

    it('should return custom models after setModels', () => {
      const customModels = [
        { id: 'test/model-1', name: 'Test Model 1' },
        { id: 'test/model-2', name: 'Test Model 2' },
      ];
      provider.setModels(customModels);
      const models = provider.getModels();
      expect(models).toHaveLength(2);
      expect(models[0].id).toBe('test/model-1');
      expect(models[1].id).toBe('test/model-2');
    });
  });

  describe('setModels', () => {
    it('should keep default models when setting empty array', () => {
      const originalCount = provider.getModels().length;
      provider.setModels([]);
      // Empty array should not change models (keeps defaults)
      expect(provider.getModels()).toHaveLength(originalCount);
    });
  });

  describe('generate', () => {
    it('should throw error when not configured', async () => {
      await expect(provider.generate({ prompt: 'test' })).rejects.toThrow(
        'Fal.ai image generation is not available'
      );
    });
  });

  describe('request size parameters', () => {
    let subscribe: ReturnType<typeof spyOn>;

    beforeEach(() => {
      provider.configure({ apiKey: TEST_API_KEYS.FALAI, enabled: true });
      subscribe = spyOn(fal, 'subscribe').mockResolvedValue({
        data: { images: [{ url: 'https://example.com/out.png' }] },
        requestId: 'req-1',
      } as never);
    });

    afterEach(() => {
      subscribe.mockRestore();
    });

    async function optionsFor(
      model: string,
      size: string,
      usesAspectRatioOnly?: boolean
    ): Promise<{ input: Record<string, unknown>; timeout?: number }> {
      await provider.generate({
        prompt: 'a lighthouse',
        profileId: 'p1',
        provider: 'falai',
        model,
        size,
        usesAspectRatioOnly,
      });
      const [, options] = subscribe.mock.calls.at(-1) as [
        string,
        { input: Record<string, unknown>; timeout?: number },
      ];
      return options;
    }

    async function inputFor(
      ...request: Parameters<typeof optionsFor>
    ): Promise<Record<string, unknown>> {
      return (await optionsFor(...request)).input;
    }

    it('gives up before the app stops waiting', async () => {
      const { timeout } = await optionsFor('openai/gpt-image-2', '1024x1024');
      expect(timeout).toBe(300_000);
    });

    it('sends aspect_ratio + resolution for a scanned model with a K resolution', async () => {
      const input = await inputFor('google/nano-banana-2.1', '16:9@2K');
      expect(input.aspect_ratio).toBe('16:9');
      expect(input.resolution).toBe('2K');
      expect(input.image_size).toBeUndefined();
    });

    it('passes non-K resolutions through unchanged', async () => {
      const input = await inputFor('blackforestlabs/flux-3/text-to-image', '1:1@512sq');
      expect(input.aspect_ratio).toBe('1:1');
      expect(input.resolution).toBe('512sq');
    });

    it('omits resolution when the size is a bare ratio', async () => {
      const input = await inputFor('krea/v2/large/text-to-image', '2.35:1', true);
      expect(input.aspect_ratio).toBe('2.35:1');
      expect('resolution' in input).toBe(false);
      expect(input.image_size).toBeUndefined();
    });

    it('converts pixel sizes to a ratio for aspect-ratio-only profiles', async () => {
      const input = await inputFor('krea/v2/large/text-to-image', '1920x1080', true);
      expect(input.aspect_ratio).toBe('16:9');
      expect('resolution' in input).toBe(false);
    });

    it('keeps sending image_size for dimension models', async () => {
      const input = await inputFor('openai/gpt-image-2', '1536x1024');
      expect(input.image_size).toEqual({ width: 1536, height: 1024 });
      expect(input.aspect_ratio).toBeUndefined();
    });

    it.each([
      ['1536x1024', '1536x1024'],
      ['1920x1080', '1536x1024'],
      ['1024x1024', '1024x1024'],
      // Stored by earlier versions, which took it for a model with aspect ratios
      ['16:9@2K', '1536x1024'],
      ['9:16@4K', '1024x1536'],
      ['1:1@1K', '1024x1024'],
    ])(
      'gives a model that knows three sizes the name of the nearest for %s',
      async (size, name) => {
        const input = await inputFor('fal-ai/gpt-image-1.5', size);
        expect(input.image_size).toBe(name);
        expect(input).not.toHaveProperty('aspect_ratio');
      }
    );

    it('keeps stored sizes for built-in aspect-ratio models working', async () => {
      const input = await inputFor('fal-ai/nano-banana-pro', '9:16@4K');
      expect(input).toMatchObject({ aspect_ratio: '9:16', resolution: '4K' });
      const fromPixels = await inputFor('fal-ai/nano-banana-pro', '1024x1024');
      expect(fromPixels).toMatchObject({ aspect_ratio: '1:1', resolution: '2K' });
    });
  });

  describe('several images', () => {
    const URLS = ['a', 'b', 'c', 'd'].map((name) => `https://example.com/${name}.png`);
    let subscribe: ReturnType<typeof spyOn>;
    let schema: ReturnType<typeof spyOn>;
    /** Whether the filter objected, for each image of an answer. */
    let filtered: boolean[] | null;

    beforeEach(() => {
      filtered = null;
      provider.configure({ apiKey: TEST_API_KEYS.FALAI, enabled: true });
      subscribe = spyOn(fal, 'subscribe').mockImplementation(((
        _model: string,
        { input }: { input: { num_images?: number } }
      ) =>
        Promise.resolve({
          data: {
            images: URLS.slice(0, input.num_images ?? 1).map((url) => ({ url })),
            has_nsfw_concepts: filtered,
          },
          requestId: 'req-1',
        })) as never);
      schema = spyOn(globalThis, 'fetch').mockImplementation(((address: string) => {
        const id = new URL(address).searchParams.get('endpoint_id') ?? '';
        const properties = id.includes('many') ? { num_images: { maximum: 4 } } : { prompt: {} };
        const openapi = { components: { schemas: { Input: { properties } } } };
        return Promise.resolve(Response.json({ models: [{ endpoint_id: id, openapi }] }));
      }) as never);
    });

    afterEach(() => {
      subscribe.mockRestore();
      schema.mockRestore();
    });

    const generate = (model: string, n: number, options?: Record<string, unknown>) =>
      provider.generate({
        prompt: 'a lighthouse',
        profileId: 'p',
        provider: 'falai',
        model,
        n,
        options,
      });

    const inputs = () =>
      subscribe.mock.calls.map(([, { input }]) => input as Record<string, unknown>);

    it('asks once when the model makes them together', async () => {
      const { data } = await generate('fal-ai/many', 4);

      expect(inputs()).toEqual([expect.objectContaining({ num_images: 4 })]);
      expect(data.map(({ url }) => url)).toEqual(URLS);
    });

    it('asks once for each image when the model makes one at a time', async () => {
      const { data } = await generate('fal-ai/single', 3);

      expect(inputs()).toHaveLength(3);
      inputs().forEach((input) => expect(input).not.toHaveProperty('num_images'));
      expect(data.map(({ index }) => index)).toEqual([0, 1, 2]);
    });

    it("leaves the number to the profile's own setting", async () => {
      await generate('fal-ai/many', 4, { num_images: 2 });

      expect(inputs()).toEqual([expect.objectContaining({ num_images: 2 })]);
    });

    it('names a black image as one that the filter stopped', async () => {
      filtered = [false, true];
      const { data } = await generate('fal-ai/many', 2);

      expect(data).toEqual([
        { url: URLS[0], mimeType: 'image/png', revisedPrompt: undefined, index: 0 },
        {
          textContent: expect.stringMatching(
            /^MODERATION_BLOCKED: Your request was blocked by Fal\.ai's content filter/
          ),
          index: 1,
        },
      ]);
    });

    it('takes the image of a model that names it differently', async () => {
      subscribe.mockResolvedValue({ data: { image: { url: URLS[0] } }, requestId: 'r' } as never);
      expect((await generate('fal-ai/other-name', 1)).data[0].url).toBe(URLS[0]);

      subscribe.mockResolvedValue({ data: {}, requestId: 'r' } as never);
      await expect(generate('fal-ai/other-name', 1)).rejects.toThrow(
        'Failed to generate image with Fal.ai: Fal.ai did not return any images.'
      );
    });
  });

  describe('default model properties', () => {
    it('Nano Banana Pro should use aspect_ratio mode', () => {
      const models = provider.getModels();
      const nano = models.find((m) => m.id === 'fal-ai/nano-banana-pro');
      expect(nano).toBeDefined();
      if (!nano) throw new Error('Nano Banana Pro model not found');
      expect(nano.sizeMode).toBe('aspect_ratio');
      expect(nano.resolutions).toContain('1K');
      expect(nano.resolutions).toContain('2K');
      expect(nano.resolutions).toContain('4K');
      expect(nano.aspectRatios).toContain('16:9');
      expect(nano.aspectRatios).toContain('9:16');
      // Size format should be ratio@resolution
      const sizes = nano.supportedSizes || [];
      expect(sizes).toContain('16:9@4K');
      expect(sizes).toContain('9:16@4K');
      expect(sizes).toContain('1:1@1K');
    });
  });
});

describe('applyProfileOptions', () => {
  it('adds profile model config to the Fal input', () => {
    const input: Record<string, unknown> = { prompt: 'a lighthouse', output_format: 'png' };
    applyProfileOptions(input, { quality: 'medium', output_format: 'jpeg' });
    expect(input).toEqual({ prompt: 'a lighthouse', output_format: 'jpeg', quality: 'medium' });
  });

  it('never replaces the prompt or copies undefined values', () => {
    const input: Record<string, unknown> = { prompt: 'a lighthouse' };
    applyProfileOptions(input, { prompt: 'something else', background: undefined });
    expect(input).toEqual({ prompt: 'a lighthouse' });
  });

  it('leaves the input alone without options', () => {
    const input: Record<string, unknown> = { prompt: 'a lighthouse' };
    applyProfileOptions(input, undefined);
    expect(input).toEqual({ prompt: 'a lighthouse' });
  });
});
