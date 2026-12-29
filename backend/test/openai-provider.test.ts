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
    let paths: string[];
    /** What the server sends for a stream, and how long it takes over the end. */
    let events: object[];
    let lastsMs: number;
    /** How the server answers a request with reference images, when it doesn't take any. */
    let refusal: (() => Response) | undefined;

    beforeEach(() => {
      asked = [];
      paths = [];
      events = [];
      lastsMs = 0;
      refusal = undefined;
      server = Bun.serve({
        port: 0,
        fetch: async (req) => {
          if (refusal && req.url.endsWith('/images/edits')) return refusal();
          const isForm = req.headers.get('content-type')?.startsWith('multipart/form-data');
          const body = isForm ? await readForm(req) : ((await req.json()) as object);
          asked.push(body as Record<string, unknown>);
          paths.push(new URL(req.url).pathname);
          if (!('stream' in body && body.stream)) {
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

    /** The fields of a form, with every image as its type and its text. */
    async function readForm(req: Request): Promise<object> {
      const form = await req.formData();
      const { 'image[]': _, prompt, ...fields } = Object.fromEntries(form);
      const images = form.getAll('image[]') as unknown as File[];
      const shown = await Promise.all(
        images.map(async (image) => `${image.name} ${image.type} ${await image.text()}`)
      );
      // A form ends its lines like a mail
      return { ...fields, prompt: String(prompt).replaceAll('\r\n', '\n'), images: shown };
    }

    const stream = () => Array.fromAsync(provider.generateStream(request));

    const withReferences: ResolvedImageRequest = {
      ...request,
      referenceImages: [
        {
          name: 'Elara',
          type: 'Character',
          data: Buffer.from('elara').toString('base64'),
          mimeType: 'image/jpeg',
          source: 'media://elara.jpg',
        },
        {
          name: 'Theron',
          type: 'Character',
          data: Buffer.from('theron').toString('base64'),
          mimeType: 'image/webp',
          source: 'media://theron.webp',
        },
      ],
    };
    const PROMPT_WITH_REFERENCES =
      'Reference images: image 1 shows "Elara" (Character), image 2 shows "Theron" (Character). Keep what they look like.\n\na lighthouse';

    it('sends reference images along to be edited, and says who they show', async () => {
      const { data } = await provider.generate({ ...withReferences, n: 2 });

      expect(paths).toEqual(['/v1/images/edits']);
      expect(asked).toEqual([
        {
          prompt: PROMPT_WITH_REFERENCES,
          model: 'gpt-image-2.6-flare',
          n: '2',
          size: '1024x1024',
          quality: 'high',
          output_format: 'png',
          images: ['image-1.jpeg image/jpeg elara', 'image-2.webp image/webp theron'],
        },
      ]);
      expect(data.map((picture) => picture.b64Json)).toEqual(['AAAA', 'BBBB']);
    });

    it('streams a picture that goes by reference images', async () => {
      events = [
        { type: 'image_edit.partial_image', b64_json: 'AAAA', partial_image_index: 0 },
        { type: 'image_edit.completed', b64_json: 'BBBB' },
      ];

      const [preview, end] = await Array.fromAsync(provider.generateStream(withReferences));

      expect(paths).toEqual(['/v1/images/edits']);
      expect(asked[0]).toMatchObject({
        prompt: PROMPT_WITH_REFERENCES,
        stream: 'true',
        partial_images: '2',
        images: ['image-1.jpeg image/jpeg elara', 'image-2.webp image/webp theron'],
      });
      expect(preview).toEqual({ type: 'partial_image', b64Json: 'AAAA', partialImageIndex: 0 });
      expect(end).toMatchObject({ type: 'completed', result: { data: [{ b64Json: 'BBBB' }] } });
    });

    const NO_REFERENCES =
      "This model can't use reference images. Switch them off, or choose another image profile.";

    it.each([
      ['has no address for them', () => new Response(null, { status: 404 }), NO_REFERENCES],
      [
        'only knows other ways to ask',
        () => Response.json({ detail: 'Method Not Allowed' }, { status: 405 }),
        NO_REFERENCES,
      ],
      [
        "doesn't know the model",
        () =>
          Response.json(
            { error: { message: 'No such model', code: 'model_not_found' } },
            { status: 404 }
          ),
        'Failed to generate image with OpenAI: 404 No such model',
      ],
    ])('says why reference images are refused by a server that %s', async (_why, answer, told) => {
      refusal = answer;

      const [streamed] = await Array.fromAsync(provider.generateStream(withReferences));
      const failure = await provider.generate(withReferences).catch((error: Error) => error);

      expect(streamed).toEqual({ type: 'error', error: told });
      expect(failure).toMatchObject({
        name: told === NO_REFERENCES ? 'BadRequestError' : 'Error',
        message: told,
      });
    });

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

    it("takes the profile's own settings, but not its prompt", async () => {
      const options = {
        prompt: 'something else',
        moderation: 'low',
        output_format: 'webp',
        // Those two were looked at before, and one of them has another name here
        quality: 'hd',
        style: 'vivid',
      };
      events = [{ type: 'image_generation.completed', b64_json: 'BBBB' }];
      const custom = { ...request, options };
      const [streamed] = await Array.fromAsync(provider.generateStream(custom));
      const { data } = await provider.generate(custom);

      const told = {
        prompt: 'a lighthouse',
        moderation: 'low',
        output_format: 'webp',
        quality: 'high',
      };
      expect(asked).toEqual([expect.objectContaining(told), expect.objectContaining(told)]);
      expect(asked[0]).not.toHaveProperty('style');
      expect(streamed).toMatchObject({ result: { data: [{ mimeType: 'image/webp' }] } });
      expect(data[0].mimeType).toBe('image/webp');
    });

    it('asks for several pictures at once', async () => {
      const { data } = await provider.generate({ ...request, n: 2, quality: 'standard' });

      expect(data.map((picture) => picture.b64Json)).toEqual(['AAAA', 'BBBB']);
      expect(asked[0]).toMatchObject({ n: 2, quality: 'medium' });
    });

    it('tells a picture that the filter stopped from one that failed', async () => {
      const error = {
        message: 'Your request was rejected by the safety system.',
        type: 'image_generation_user_error',
        code: 'moderation_blocked',
      };
      const told = expect.stringMatching(
        /^MODERATION_BLOCKED: Your request was blocked by OpenAI's content filter/
      );
      events = [{ type: 'error', error }];
      expect(await stream()).toEqual([{ type: 'error', error: told }]);

      refusal = () => Response.json({ error }, { status: 400 });
      const failure = await provider.generate(withReferences).catch((reason: Error) => reason);
      expect((failure as Error).message).toEqual(told);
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
