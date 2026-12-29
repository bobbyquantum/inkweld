import { describe, it, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { StableDiffusionProvider } from '../src/services/image-providers/stable-diffusion-provider';
import type { ResolvedImageRequest } from '../src/types/image-generation';
import { TEST_API_KEYS } from './test-credentials';

describe('StableDiffusionProvider', () => {
  let provider: StableDiffusionProvider;

  beforeEach(() => {
    provider = new StableDiffusionProvider();
  });

  describe('isAvailable', () => {
    it('should return false when not configured', () => {
      expect(provider.isAvailable()).toBe(false);
    });

    it('should return true when configured with endpoint and enabled', () => {
      provider.configure({ endpoint: 'http://localhost:7860', enabled: true });
      expect(provider.isAvailable()).toBe(true);
    });

    it('should return false when enabled but no endpoint', () => {
      provider.configure({ enabled: true });
      expect(provider.isAvailable()).toBe(false);
    });

    it('should return false when endpoint set but not enabled', () => {
      provider.configure({ endpoint: 'http://localhost:7860', enabled: false });
      expect(provider.isAvailable()).toBe(false);
    });
  });

  describe('configure', () => {
    it('should configure with optional API key', () => {
      provider.configure({
        apiKey: TEST_API_KEYS.GENERIC,
        endpoint: 'http://localhost:7860',
        enabled: true,
      });
      expect(provider.isAvailable()).toBe(true);
    });
  });

  describe('getModels', () => {
    it('should return default models when not configured', () => {
      const models = provider.getModels();
      expect(models.length).toBeGreaterThan(0);
      expect(models[0].id).toBe('sd-default');
      expect(models[0].name).toBe('Default Model');
      expect(models[0].provider).toBe('stable-diffusion');
    });
  });

  describe('generate', () => {
    it('should throw error when not configured', async () => {
      await expect(
        provider.generate({
          prompt: 'test',
          profileId: 'p1',
          provider: 'stable-diffusion',
          model: 'sd-default',
        })
      ).rejects.toThrow('not available');
    });
  });

  describe('asking for an image', () => {
    const request: ResolvedImageRequest = {
      prompt: 'a lighthouse',
      profileId: 'p1',
      provider: 'stable-diffusion',
      model: 'sd-default',
      size: '1024x1792',
    };
    let asked: { url: string; key: string | null; body: Record<string, unknown> }[];
    let fetchSpy: ReturnType<typeof spyOn>;

    beforeEach(() => {
      asked = [];
      provider.configure({ endpoint: 'http://sd.test:7860', enabled: true });
      fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(((
        url: string,
        init: RequestInit
      ) => {
        const key = new Headers(init.headers).get('Authorization');
        asked.push({ url, key, body: JSON.parse(init.body as string) });
        return Promise.resolve(Response.json({ images: ['QUJD'], parameters: {}, info: '' }));
      }) as never);
    });

    afterEach(() => {
      fetchSpy.mockRestore();
    });

    it('makes one from the text alone', async () => {
      const { data } = await provider.generate(request);

      expect(data).toEqual([{ b64Json: 'QUJD', mimeType: 'image/png', index: 0 }]);
      expect(asked[0].url).toBe('http://sd.test:7860/sdapi/v1/txt2img');
      expect(asked[0].body).toMatchObject({ prompt: 'a lighthouse', width: 1024, height: 1792 });
      expect(asked[0].body).not.toHaveProperty('init_images');
      // Which model it is, the WebUI decides
      expect(asked[0].body).not.toHaveProperty('override_settings');
    });

    it.each([
      ['', null],
      ['a-key', 'Bearer a-key'],
      // As in --api-auth of the WebUI
      ['ann:pass', `Basic ${btoa('ann:pass')}`],
    ])('sends the key %p in the form that is asked for', async (apiKey, key) => {
      provider.configure({ endpoint: 'http://sd.test:7860/', apiKey });
      await provider.generate(request);

      expect(asked[0]).toMatchObject({ url: 'http://sd.test:7860/sdapi/v1/txt2img', key });
    });

    it('draws with the model of the profile', async () => {
      const { model } = await provider.generate({ ...request, model: 'dreamshaper_8' });

      expect(asked[0].body.override_settings).toEqual({ sd_model_checkpoint: 'dreamshaper_8' });
      expect(model).toBe('dreamshaper_8');
    });

    it("takes the profile's own settings, but not its prompt", async () => {
      await provider.generate({
        ...request,
        model: 'turbo',
        options: {
          prompt: 'something else',
          steps: 6,
          sampler_name: 'Euler a',
          override_settings: { CLIP_stop_at_last_layers: 2 },
        },
      });

      expect(asked[0].body).toMatchObject({
        prompt: 'a lighthouse',
        steps: 6,
        cfg_scale: 7,
        sampler_name: 'Euler a',
        override_settings: { sd_model_checkpoint: 'turbo', CLIP_stop_at_last_layers: 2 },
      });
    });

    it.each([
      [
        'an option that it does not take',
        422,
        { detail: [{ loc: ['body', 'steps'], msg: 'value is not a valid integer' }] },
        ' 422 steps: value is not a valid integer',
      ],
      ['a wrong name', 404, { detail: 'Sampler not found' }, ' 404 Sampler not found'],
      [
        'an error while drawing',
        500,
        { error: 'OutOfMemoryError', detail: '', body: '', errors: 'CUDA out of memory' },
        ' 500 CUDA out of memory',
      ],
      ['nothing', 500, 'Internal Server Error', ' 500'],
    ])('says why the WebUI refused: %s', async (_what, status, body, told) => {
      fetchSpy.mockResolvedValue(Response.json(body, { status }) as never);

      const failure = await provider.generate(request).catch((error: Error) => error.message);

      expect(failure).toEndWith(`Stable Diffusion API error:${told}`);
    });

    it('starts from a reference image without stretching it', async () => {
      await provider.generate({
        ...request,
        referenceImages: [
          {
            name: 'Elara',
            type: 'Character',
            data: 'RUxB',
            mimeType: 'image/jpeg',
            source: 'media://elara.jpg',
          },
        ],
      });

      expect(asked[0].url).toBe('http://sd.test:7860/sdapi/v1/img2img');
      expect(asked[0].body).toMatchObject({
        // This model reads no sentences about images
        prompt: 'a lighthouse',
        width: 1024,
        height: 1792,
        init_images: ['RUxB'],
        denoising_strength: 0.75,
        resize_mode: 1,
      });
    });
  });

  describe('getStatus', () => {
    it('should return unavailable status when not configured', () => {
      const status = provider.getStatus();
      expect(status.type).toBe('stable-diffusion');
      expect(status.name).toBe('Stable Diffusion');
      expect(status.available).toBe(false);
      expect(status.enabled).toBe(false);
    });

    it('should return available status when configured', () => {
      provider.configure({ endpoint: 'http://localhost:7860', enabled: true });
      const status = provider.getStatus();
      expect(status.available).toBe(true);
      expect(status.enabled).toBe(true);
      expect(status.error).toBeUndefined();
    });

    it('should include error when enabled but no endpoint', () => {
      provider.configure({ enabled: true });
      const status = provider.getStatus();
      expect(status.available).toBe(false);
      expect(status.enabled).toBe(true);
      expect(status.error).toBeDefined();
      expect(status.error).toContain('Endpoint');
    });
  });

  describe('default model properties', () => {
    it('should have models with expected properties', () => {
      for (const model of provider.getModels()) {
        expect(model).toHaveProperty('id');
        expect(model).toHaveProperty('name');
        expect(model).toHaveProperty('provider');
        expect(model.provider).toBe('stable-diffusion');
        expect(model).toHaveProperty('supportedSizes');
        expect(model.supportedSizes.length).toBeGreaterThan(0);
      }
    });

    it('default model should limit to 4 images', () => {
      expect(provider.getModels()[0].maxImages).toBe(4);
    });
  });
});
