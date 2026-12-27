import { describe, it, expect, afterEach, beforeEach, spyOn } from 'bun:test';
import {
  OpenAIImageProvider,
  DEFAULT_OPENAI_MODELS,
} from '../src/services/image-providers/openai-provider';
import type { ResolvedImageRequest } from '../src/types/image-generation';
import { TEST_API_KEYS } from './test-credentials';

describe('OpenAIImageProvider', () => {
  let provider: OpenAIImageProvider;

  beforeEach(() => {
    provider = new OpenAIImageProvider();
  });

  describe('isAvailable', () => {
    it('should return false when not configured', () => {
      expect(provider.isAvailable()).toBe(false);
    });

    it('should return true when configured with API key and enabled', () => {
      provider = new OpenAIImageProvider({ apiKey: TEST_API_KEYS.OPENAI, enabled: true });
      expect(provider.isAvailable()).toBe(true);
    });

    it('should return false when API key set but not enabled', () => {
      provider = new OpenAIImageProvider({ apiKey: TEST_API_KEYS.OPENAI, enabled: false });
      expect(provider.isAvailable()).toBe(false);
    });

    it('should return false when enabled but no API key', () => {
      provider.configure({ enabled: true });
      expect(provider.isAvailable()).toBe(false);
    });
  });

  describe('configure', () => {
    it('should configure with custom models', () => {
      const customModels = [
        {
          id: 'custom-model',
          name: 'Custom Model',
          provider: 'openai' as const,
          supportedSizes: ['1024x1024' as const],
          supportsQuality: true,
          supportsStyle: false,
          maxImages: 1,
        },
      ];
      provider.configure({ apiKey: TEST_API_KEYS.OPENAI, enabled: true, models: customModels });
      const models = provider.getModels();
      expect(models).toHaveLength(1);
      expect(models[0].id).toBe('custom-model');
    });

    it('should keep default models when configuring without models', () => {
      provider.configure({ apiKey: TEST_API_KEYS.OPENAI, enabled: true });
      expect(provider.getModels()).toEqual(DEFAULT_OPENAI_MODELS);
    });

    it('should reinitialise OpenAI client when API key changes', () => {
      provider.configure({ apiKey: TEST_API_KEYS.OPENAI, enabled: true });
      expect(provider.isAvailable()).toBe(true);
      // Clear key → client should be nulled
      provider.configure({ apiKey: '' });
      expect(provider.isAvailable()).toBe(false);
    });
  });

  describe('setModels', () => {
    it('should update models list', () => {
      const newModels = [{ id: 'new/model', name: 'New Model' }];
      provider.setModels(newModels);
      expect(provider.getModels()).toHaveLength(1);
      expect(provider.getModels()[0].id).toBe('new/model');
    });

    it('should set provider field to openai', () => {
      provider.setModels([{ id: 'test', name: 'Test' }]);
      expect(provider.getModels()[0].provider).toBe('openai');
    });

    it('should keep existing models when setting empty array', () => {
      const originalCount = provider.getModels().length;
      provider.setModels([]);
      expect(provider.getModels()).toHaveLength(originalCount);
    });
  });

  describe('generate', () => {
    it('should throw error when not configured', async () => {
      await expect(
        provider.generate({
          prompt: 'test',
          profileId: 'p1',
          provider: 'openai',
          model: 'gpt-image-2.6-flare',
        })
      ).rejects.toThrow('not available');
    });
  });

  describe('generateStream', () => {
    it('should yield error event when not configured', async () => {
      const events: unknown[] = [];
      for await (const event of provider.generateStream({
        prompt: 'test',
        profileId: 'p1',
        provider: 'openai',
        model: 'gpt-image-2.6-flare',
      })) {
        events.push(event);
      }
      expect(events).toHaveLength(1);
      expect((events[0] as { type: string }).type).toBe('error');
    });
  });

  describe('against a stand-in for OpenAI', () => {
    const request: ResolvedImageRequest = {
      prompt: 'a lighthouse',
      profileId: 'p1',
      provider: 'openai',
      model: 'gpt-image-2.6-flare',
      quality: 'hd',
    };
    let server: ReturnType<typeof Bun.serve>;
    let redirect: { mockRestore(): void };
    let asked: Record<string, unknown>[];
    /** What the server sends for a stream, and how long it takes over the end. */
    let events: object[];
    let lastsMs: number;

    beforeEach(() => {
      asked = [];
      events = [];
      lastsMs = 0;
      server = Bun.serve({
        port: 0,
        fetch: async (req) => {
          const body = (await req.json()) as { stream?: boolean };
          asked.push(body);
          if (!body.stream) {
            return Response.json({
              created: 1,
              data: [{ b64_json: 'AAAA' }, { b64_json: 'BBBB' }],
            });
          }
          return new Response(
            new ReadableStream({
              async start(controller) {
                for (const event of events) {
                  controller.enqueue(`data: ${JSON.stringify(event)}\n\n`);
                }
                await Bun.sleep(lastsMs);
                controller.close();
              },
            }),
            { headers: { 'Content-Type': 'text/event-stream' } }
          );
        },
      });
      const { fetch: realFetch } = globalThis;
      redirect = spyOn(globalThis, 'fetch').mockImplementation(((url: string, init: RequestInit) =>
        realFetch(url.replace('https://api.openai.com', server.url.origin), init)) as never);
      provider.configure({ apiKey: TEST_API_KEYS.OPENAI, enabled: true });
    });

    afterEach(() => {
      redirect.mockRestore();
      server.stop(true);
    });

    const stream = () => Array.fromAsync(provider.generateStream(request));

    it('streams one picture with previews', async () => {
      events = [
        { type: 'image_generation.partial_image', b64_json: 'AAAA', partial_image_index: 0 },
        { type: 'image_generation.completed', b64_json: 'BBBB' },
      ];

      const [preview, end] = await stream();

      expect(preview).toEqual({ type: 'partial_image', b64Json: 'AAAA', partialImageIndex: 0 });
      expect(end).toMatchObject({ type: 'completed', result: { data: [{ b64Json: 'BBBB' }] } });
      expect(asked).toEqual([
        {
          prompt: 'a lighthouse',
          model: 'gpt-image-2.6-flare',
          n: 1,
          size: '1024x1024',
          quality: 'high',
          output_format: 'png',
          stream: true,
          partial_images: 2,
        },
      ]);
    });

    it('asks for several pictures at once', async () => {
      const { data } = await provider.generate({ ...request, n: 2, quality: 'standard' });

      expect(data.map((picture) => picture.b64Json)).toEqual(['AAAA', 'BBBB']);
      expect(asked[0]).toMatchObject({ n: 2, quality: 'medium' });
    });

    it('says so when a stream ends without a picture', async () => {
      events = [{ type: 'image_generation.partial_image', b64_json: 'AAAA' }];

      expect((await stream()).at(-1)).toEqual({
        type: 'error',
        error: 'OpenAI sent no finished image',
      });
    });

    it.each([
      ['before the first preview', []],
      ['after a preview', [{ type: 'image_generation.partial_image', b64_json: 'AAAA' }]],
    ])('says so when a picture takes too long %s', async (_when, sent) => {
      const { setTimeout: realTimeout } = globalThis;
      const limit = spyOn(globalThis, 'setTimeout').mockImplementation(((
        action: () => void,
        ms: number
      ) => realTimeout(action, ms === 300_000 ? 30 : ms)) as never);
      events = sent;
      lastsMs = 500;

      const told = await stream();
      limit.mockRestore();

      expect(told.at(-1)).toEqual({
        type: 'error',
        error: 'OpenAI streaming image generation timed out',
      });
    });
  });

  describe('getStatus', () => {
    it('should return unavailable status when not configured', () => {
      const status = provider.getStatus();
      expect(status.type).toBe('openai');
      expect(status.name).toBe('OpenAI');
      expect(status.available).toBe(false);
      expect(status.enabled).toBe(false);
    });

    it('should return available status when configured', () => {
      provider.configure({ apiKey: TEST_API_KEYS.OPENAI, enabled: true });
      const status = provider.getStatus();
      expect(status.available).toBe(true);
      expect(status.enabled).toBe(true);
      expect(status.models).toEqual(DEFAULT_OPENAI_MODELS);
      expect(status.error).toBeUndefined();
    });

    it('should include error when enabled but unavailable', () => {
      provider.configure({ enabled: true }); // No API key
      const status = provider.getStatus();
      expect(status.available).toBe(false);
      expect(status.enabled).toBe(true);
      expect(status.error).toBeDefined();
    });
  });
});
