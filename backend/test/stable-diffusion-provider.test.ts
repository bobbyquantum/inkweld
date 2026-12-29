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
    let asked: { url: string; body: Record<string, unknown> }[];
    let fetchSpy: ReturnType<typeof spyOn>;

    beforeEach(() => {
      asked = [];
      provider.configure({ endpoint: 'http://sd.test:7860', enabled: true });
      fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(((
        url: string,
        init: RequestInit
      ) => {
        asked.push({ url, body: JSON.parse(init.body as string) });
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

  describe('fetchModels', () => {
    it('should return defaults when not available', async () => {
      const models = await provider.fetchModels();
      expect(models.length).toBeGreaterThan(0);
      expect(models[0].id).toBe('sd-default');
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
