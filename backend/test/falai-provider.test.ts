import { describe, it, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { fal } from '@fal-ai/client';
import {
  FalAiImageProvider,
  applyProfileOptions,
  parseAspectRatioSize,
} from '../src/services/image-providers/falai-provider';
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
      // Check that default models include FLUX 2 Pro, GPT Image 1.5, and Nano Banana Pro
      const modelIds = models.map((m) => m.id);
      expect(modelIds).toContain('fal-ai/flux-2-pro');
      expect(modelIds).toContain('fal-ai/gpt-image-1.5');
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

    it('keeps stored sizes for built-in aspect-ratio models working', async () => {
      const input = await inputFor('fal-ai/nano-banana-pro', '9:16@4K');
      expect(input).toMatchObject({ aspect_ratio: '9:16', resolution: '4K' });
      const fromPixels = await inputFor('fal-ai/nano-banana-pro', '1024x1024');
      expect(fromPixels).toMatchObject({ aspect_ratio: '1:1', resolution: '2K' });
    });
  });

  describe('parseAspectRatioSize', () => {
    it('parses ratio@resolution sizes', () => {
      expect(parseAspectRatioSize('16:9@4K')).toEqual({ ratio: '16:9', resolution: '4K' });
      expect(parseAspectRatioSize('1:1@512sq')).toEqual({ ratio: '1:1', resolution: '512sq' });
      expect(parseAspectRatioSize('2.35:1@2k')).toEqual({ ratio: '2.35:1', resolution: '2k' });
    });

    it('parses bare ratios without a resolution', () => {
      expect(parseAspectRatioSize('16:9')).toEqual({ ratio: '16:9' });
    });

    it('rejects pixel sizes and auto', () => {
      expect(parseAspectRatioSize('1024x1024')).toBeNull();
      expect(parseAspectRatioSize('auto')).toBeNull();
      expect(parseAspectRatioSize('16:9@')).toBeNull();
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
