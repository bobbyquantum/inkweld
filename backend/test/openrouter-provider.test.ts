import { describe, it, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { OpenRouterImageProvider } from '../src/services/image-providers/openrouter-provider';
import type { ResolvedImageRequest } from '../src/types/image-generation';
import { TEST_API_KEYS } from './test-credentials';

describe('OpenRouterImageProvider', () => {
  let provider: OpenRouterImageProvider;

  beforeEach(() => {
    provider = new OpenRouterImageProvider();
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

    it('should return false when enabled but no API key', () => {
      provider.configure({ enabled: true });
      expect(provider.isAvailable()).toBe(false);
    });
  });

  describe('configure', () => {
    it('should configure with custom models', () => {
      const customModels = [{ id: 'openrouter/flux', name: 'FLUX' }];
      provider.configure({
        apiKey: TEST_API_KEYS.GENERIC,
        enabled: true,
        models: customModels,
      });
      const models = provider.getModels();
      expect(models).toHaveLength(1);
      expect(models[0].id).toBe('openrouter/flux');
    });

    it('should keep empty models when configuring without models', () => {
      provider.configure({ apiKey: TEST_API_KEYS.GENERIC, enabled: true });
      // OpenRouter starts with no default models
      expect(provider.getModels()).toEqual([]);
    });
  });

  describe('setModels', () => {
    it('should update models list', () => {
      const newModels = [
        { id: 'flux/schnell', name: 'FLUX Schnell' },
        { id: 'gemini/vision', name: 'Gemini Vision' },
      ];
      provider.setModels(newModels);
      expect(provider.getModels()).toHaveLength(2);
    });

    it('should set provider field to openrouter', () => {
      provider.setModels([{ id: 'test', name: 'Test' }]);
      expect(provider.getModels()[0].provider).toBe('openrouter');
    });

    it('should keep existing models when setting empty array', () => {
      provider.setModels([{ id: 'model', name: 'M' }]);
      provider.setModels([]); // Should not clear
      expect(provider.getModels()).toHaveLength(1);
    });
  });

  describe('generate', () => {
    it('should throw error when not configured', async () => {
      await expect(
        provider.generate({
          prompt: 'test',
          profileId: 'p1',
          provider: 'openrouter',
          model: 'test-model',
        })
      ).rejects.toThrow('not available');
    });
  });

  describe('getStatus', () => {
    it('should return unavailable status when not configured', () => {
      const status = provider.getStatus();
      expect(status.type).toBe('openrouter');
      expect(status.name).toBe('OpenRouter');
      expect(status.available).toBe(false);
      expect(status.enabled).toBe(false);
    });

    it('should return available status when configured', () => {
      provider.configure({ apiKey: TEST_API_KEYS.GENERIC, enabled: true });
      const status = provider.getStatus();
      expect(status.available).toBe(true);
      expect(status.enabled).toBe(true);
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

  describe('asking for an image', () => {
    const PNG = 'data:image/png;base64,QUJD';
    const CHAT_ANSWER = { choices: [{ message: { images: [{ image_url: { url: PNG } }] } }] };
    const NOT_FOUND = { error: { message: 'No endpoints found for this model' } };

    /** What was asked, in order. */
    let asked: { path: string; body: Record<string, unknown> }[];
    let answers: { status?: number; json: unknown }[];
    let fetchSpy: ReturnType<typeof spyOn>;

    beforeEach(() => {
      asked = [];
      answers = [];
      provider.configure({ apiKey: TEST_API_KEYS.GENERIC, enabled: true });
      fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(((
        url: string,
        init: RequestInit
      ) => {
        const path = url.replace('https://openrouter.ai/api/v1/', '');
        asked.push({ path, body: JSON.parse(init.body as string) });
        const { status = 200, json } = answers[asked.length - 1] ?? { json: CHAT_ANSWER };
        return Promise.resolve(Response.json(json, { status }));
      }) as never);
    });

    afterEach(() => {
      fetchSpy.mockRestore();
    });

    const request = (over: Partial<ResolvedImageRequest> = {}): ResolvedImageRequest => ({
      prompt: 'a lighthouse',
      profileId: 'p1',
      provider: 'openrouter',
      model: 'google/some-image-model',
      size: '16:9',
      ...over,
    });

    const reference = (name: string, data: string, mimeType = 'image/jpeg') => ({
      name,
      type: 'Character',
      data,
      mimeType,
      source: `media://${name}.jpg`,
    });

    it('sends reference images to any model, and says who they show', async () => {
      const result = await provider.generate(
        request({
          referenceImages: [reference('Elara', 'RUxB'), reference('Theron', 'VEhF', 'image/webp')],
        })
      );

      expect(asked).toHaveLength(1);
      expect(asked[0].path).toBe('chat/completions');
      const [{ content }] = asked[0].body.messages as { content: Record<string, unknown>[] }[];
      expect(content.slice(1)).toEqual([
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,RUxB' } },
        { type: 'image_url', image_url: { url: 'data:image/webp;base64,VEhF' } },
      ]);
      expect(content[0].text).toBe(
        'Reference images: image 1 shows "Elara" (Character), image 2 shows "Theron" (Character). Keep what they look like.\n\na lighthouse'
      );
      expect(result.data).toEqual([{ b64Json: 'QUJD', mimeType: 'image/png', index: 0 }]);
    });

    it.each([
      ['16:9', { aspect_ratio: '16:9' }],
      ['1536x1024', { aspect_ratio: '3:2' }],
      ['1:1', undefined],
      ['1024x1024', undefined],
      ['auto', undefined],
    ] as const)('asks for the shape of %s', async (size, config) => {
      await provider.generate(request({ size }));
      expect(asked[0].body.image_config).toEqual(config);
    });

    it('asks the Image API for a model that chat completions has not, and there at once later', async () => {
      const model = 'openai/image-api-only';
      const imageAnswer = { data: [{ b64_json: 'QUJD', media_type: 'image/webp' }] };
      answers = [{ status: 404, json: NOT_FOUND }, { json: imageAnswer }, { json: imageAnswer }];

      const first = await provider.generate(
        request({ model, size: '1024x1536', referenceImages: [reference('Elara', 'RUxB')] })
      );
      expect(first.data).toEqual([
        { b64Json: 'QUJD', url: undefined, mimeType: 'image/webp', index: 0 },
      ]);
      expect(asked.map(({ path }) => path)).toEqual(['chat/completions', 'images']);
      expect(asked[1].body).toEqual({
        model,
        prompt: expect.stringContaining('image 1 shows "Elara"'),
        aspect_ratio: '2:3',
        input_references: [
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,RUxB' } },
        ],
      });

      // Its objects are replaced every few seconds, and what they learned stays
      provider = new OpenRouterImageProvider({ apiKey: TEST_API_KEYS.GENERIC, enabled: true });
      await provider.generate(request({ model }));
      expect(asked.map(({ path }) => path).slice(2)).toEqual(['images']);
      expect(asked[2].body).not.toHaveProperty('input_references');
    });

    it.each([
      ['has no such model', 404, 'No model found for "gone/model"'],
      ['knows it as a model for text', 400, 'Model "gone/model" does not support image output'],
    ])('reports the first refusal when the Image API %s', async (_, status, message) => {
      answers = [
        { status: 404, json: NOT_FOUND },
        { status, json: { error: { message } } },
      ];
      await expect(provider.generate(request({ model: 'gone/model' }))).rejects.toThrow(
        'Failed to generate image with OpenRouter: OpenRouter API error (404): No endpoints found'
      );
    });

    it('reports why the Image API refused a model that it has', async () => {
      answers = [
        { status: 404, json: NOT_FOUND },
        { status: 402, json: { error: { message: 'Insufficient credits' } } },
      ];
      await expect(provider.generate(request({ model: 'new/model' }))).rejects.toThrow(
        'OpenRouter API error (402): Insufficient credits'
      );
    });

    it('does not ask a second time when a filter or the account stops it', async () => {
      answers = [
        { status: 403, json: { error: { message: 'x', metadata: { raw: 'Request Moderated' } } } },
        { status: 402, json: { error: { message: 'Insufficient credits' } } },
      ];
      await expect(provider.generate(request())).rejects.toThrow(/^MODERATION_BLOCKED:/);
      await expect(provider.generate(request())).rejects.toThrow('Insufficient credits');
      expect(asked.map(({ path }) => path)).toEqual(['chat/completions', 'chat/completions']);
    });

    it('asks once for each image, and keeps those that came', async () => {
      const blocked = { error: { message: 'Content Moderated', metadata: { provider_name: 'X' } } };
      answers = [{ json: CHAT_ANSWER }, { status: 403, json: blocked }, { json: CHAT_ANSWER }];

      const { data } = await provider.generate(request({ n: 3 }));

      expect(asked).toHaveLength(3);
      expect(data).toEqual([
        { b64Json: 'QUJD', mimeType: 'image/png', index: 0 },
        {
          textContent: expect.stringMatching(
            /^MODERATION_BLOCKED: .* blocked by X's content filter/
          ),
          index: 1,
        },
        { b64Json: 'QUJD', mimeType: 'image/png', index: 2 },
      ]);
    });

    it('stops waiting before the app does', async () => {
      const limits: number[] = [];
      const timers = spyOn(globalThis, 'setTimeout').mockImplementation(((
        run: () => void,
        ms: number
      ) => {
        limits.push(ms);
        run();
        return 0;
      }) as never);
      fetchSpy.mockImplementation(((_: string, { signal }: RequestInit) =>
        signal?.aborted
          ? Promise.reject(new DOMException('Aborted', 'AbortError'))
          : Promise.resolve(Response.json(CHAT_ANSWER))) as never);
      try {
        await expect(provider.generate(request())).rejects.toThrow('timed out');
      } finally {
        timers.mockRestore();
      }
      expect(limits).toEqual([300_000]);
    });
  });

  describe('wrapError', () => {
    type Internals = { wrapError: (e: unknown) => Error };
    const internals = () => provider as unknown as Internals;

    it('wraps an Error with the provider message', () => {
      expect(internals().wrapError(new Error('boom')).message).toContain('boom');
    });

    it('handles non-Error throwables', () => {
      const wrapped = internals().wrapError('string failure');
      expect(wrapped.message).toContain('Unknown error');
    });

    it('reports timeouts for AbortError', () => {
      const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
      expect(internals().wrapError(abort).message).toContain('timed out');
    });

    it('passes moderation errors through unchanged', () => {
      const err = new Error('MODERATION_BLOCKED: nope');
      expect(internals().wrapError(err)).toBe(err);
    });
  });
});
