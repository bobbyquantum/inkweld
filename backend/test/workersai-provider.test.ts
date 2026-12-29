import { describe, it, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { WorkersAIImageProvider } from '../src/services/image-providers/workersai-provider';
import type { ReferenceImage, ResolvedImageRequest } from '../src/types/image-generation';
import { TEST_API_KEYS } from './test-credentials';

describe('WorkersAIImageProvider', () => {
  let provider: WorkersAIImageProvider;

  beforeEach(() => {
    provider = new WorkersAIImageProvider();
  });

  describe('isAvailable', () => {
    it('should return false when not configured', () => {
      expect(provider.isAvailable()).toBe(false);
    });

    it('should return true with REST API credentials (apiKey + accountId + enabled)', () => {
      provider.configure({
        apiKey: TEST_API_KEYS.GENERIC,
        accountId: 'test-account-id',
        enabled: true,
      });
      expect(provider.isAvailable()).toBe(true);
    });

    it('should return false when missing accountId', () => {
      provider.configure({ apiKey: TEST_API_KEYS.GENERIC, enabled: true });
      expect(provider.isAvailable()).toBe(false);
    });

    it('should return false when missing apiKey', () => {
      provider.configure({ accountId: 'test-account-id', enabled: true });
      expect(provider.isAvailable()).toBe(false);
    });

    it('should return false when not enabled', () => {
      provider.configure({
        apiKey: TEST_API_KEYS.GENERIC,
        accountId: 'test-account-id',
        enabled: false,
      });
      expect(provider.isAvailable()).toBe(false);
    });

    it('should return true with AI binding even without REST credentials', () => {
      const mockBinding = { run: async () => ({}) };
      provider.setAiBinding(mockBinding);
      expect(provider.isAvailable()).toBe(true);
    });

    it('should also accept AI binding via configure', () => {
      const mockBinding = { run: async () => ({}) };
      provider.configure({ aiBinding: mockBinding });
      expect(provider.isAvailable()).toBe(true);
    });
  });

  describe('configure', () => {
    it('should configure with custom models', () => {
      const customModels = [{ id: '@cf/flux-schnell', name: 'FLUX Schnell' }];
      provider.configure({
        apiKey: TEST_API_KEYS.GENERIC,
        accountId: 'acct-123',
        enabled: true,
        models: customModels,
      });
      const models = provider.getModels();
      expect(models).toHaveLength(1);
      expect(models[0].id).toBe('@cf/flux-schnell');
    });

    it('should keep empty models when configuring without models', () => {
      provider.configure({
        apiKey: TEST_API_KEYS.GENERIC,
        accountId: 'acct-123',
        enabled: true,
      });
      // Workers AI starts with no default models
      expect(provider.getModels()).toEqual([]);
    });
  });

  describe('setModels', () => {
    it('should update models list', () => {
      const newModels = [
        { id: '@cf/model-a', name: 'Model A' },
        { id: '@cf/model-b', name: 'Model B' },
      ];
      provider.setModels(newModels);
      expect(provider.getModels()).toHaveLength(2);
    });

    it('should set provider field to workersai', () => {
      provider.setModels([{ id: 'test', name: 'Test' }]);
      expect(provider.getModels()[0].provider).toBe('workersai');
    });

    it('should keep existing models when setting empty array', () => {
      provider.setModels([{ id: 'x', name: 'X' }]);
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
          provider: 'workersai',
          model: '@cf/test-model',
        })
      ).rejects.toThrow('not available');
    });
  });

  describe('getStatus', () => {
    it('should return unavailable status when not configured', () => {
      const status = provider.getStatus();
      expect(status.type).toBe('workersai');
      expect(status.name).toBe('Cloudflare Workers AI');
      expect(status.available).toBe(false);
      expect(status.enabled).toBe(false);
    });

    it('should return available status with REST API credentials', () => {
      provider.configure({
        apiKey: TEST_API_KEYS.GENERIC,
        accountId: 'acct-123',
        enabled: true,
      });
      const status = provider.getStatus();
      expect(status.available).toBe(true);
      expect(status.enabled).toBe(true);
      expect(status.error).toBeUndefined();
    });

    it('should return available status with AI binding', () => {
      provider.setAiBinding({ run: async () => ({}) });
      const status = provider.getStatus();
      expect(status.available).toBe(true);
    });

    it('should include error when enabled but credentials missing', () => {
      provider.configure({ enabled: true });
      const status = provider.getStatus();
      expect(status.available).toBe(false);
      expect(status.enabled).toBe(true);
      expect(status.error).toBeDefined();
      expect(status.error).toContain('API token');
    });
  });

  describe('constructor with config', () => {
    it('should accept accountId in constructor', () => {
      provider = new WorkersAIImageProvider({
        apiKey: TEST_API_KEYS.GENERIC,
        accountId: 'acct-from-ctor',
        enabled: true,
      });
      expect(provider.isAvailable()).toBe(true);
    });
  });

  describe('asking for an image', () => {
    const FLUX = '@cf/black-forest-labs/flux-2-klein-4b';
    const LUCID = '@cf/leonardo/lucid-origin';

    const reference = (name: string, mimeType: string): ReferenceImage => ({
      name,
      type: 'Character',
      data: Buffer.from(name.toLowerCase()).toString('base64'),
      mimeType,
      source: `media://${name}`,
    });
    const references = [reference('Elara', 'image/jpeg'), reference('Theron', 'image/png')];

    const request = (model: string, referenceImages: ReferenceImage[]): ResolvedImageRequest => ({
      prompt: 'a lighthouse',
      profileId: 'p1',
      provider: 'workersai',
      model,
      size: '1024x1024',
      options: { steps: 4 },
      referenceImages,
    });

    /** The fields of a form, with every image as its type and its text. */
    async function readForm(response: Response): Promise<Record<string, string>> {
      const form = await response.formData();
      const fields = await Promise.all(
        [...form.entries()].map(async ([field, value]) => {
          // A form ends its lines like a mail
          if (typeof value === 'string') return [field, value.replaceAll('\r\n', '\n')];
          const file = value as Blob;
          return [field, `${file.type} ${await file.text()}`];
        })
      );
      return Object.fromEntries(fields);
    }

    const FORM = {
      prompt:
        'Reference images: image 1 shows "Elara" (Character), image 2 shows "Theron" (Character). Keep what they look like.\n\na lighthouse',
      width: '1024',
      height: '1024',
      steps: '4',
      input_image_0: 'image/jpeg elara',
      input_image_1: 'image/png theron',
    };

    describe('through the REST API', () => {
      let asked: { url: string; init: RequestInit }[];
      let fetchSpy: ReturnType<typeof spyOn>;

      beforeEach(() => {
        asked = [];
        provider.configure({ apiKey: TEST_API_KEYS.GENERIC, accountId: 'acc', enabled: true });
        fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(((
          url: string,
          init: RequestInit
        ) => {
          asked.push({ url, init });
          return Promise.resolve(Response.json({ result: { image: 'QUJD' } }));
        }) as never);
      });

      afterEach(() => {
        fetchSpy.mockRestore();
      });

      it('gives FLUX.2 a field for every reference image', async () => {
        const { data } = await provider.generate(request(FLUX, references));

        expect(data[0].b64Json).toBe('QUJD');
        const [{ url, init }] = asked;
        expect(url).toBe(`https://api.cloudflare.com/client/v4/accounts/acc/ai/run/${FLUX}`);
        // The boundary between the fields is only known to fetch
        expect(init.headers).not.toHaveProperty('Content-Type');
        expect(await readForm(new Response(init.body as FormData))).toEqual(FORM);
      });

      it('lets another model start from the image', async () => {
        await provider.generate(request(LUCID, references.slice(0, 1)));

        const [{ init }] = asked;
        expect(init.headers).toHaveProperty('Content-Type', 'application/json');
        expect(JSON.parse(init.body as string)).toEqual({
          prompt: 'a lighthouse',
          width: 1024,
          height: 1024,
          num_steps: 4,
          image_b64: Buffer.from('elara').toString('base64'),
        });
      });

      it('asks once for each image', async () => {
        const { data } = await provider.generate({ ...request(LUCID, []), n: 2 });

        expect(asked).toHaveLength(2);
        expect(data.map(({ b64Json, index }) => [b64Json, index])).toEqual([
          ['QUJD', 0],
          ['QUJD', 1],
        ]);
      });

      it('sends no image field when there is none', async () => {
        await provider.generate(request(LUCID, []));
        await provider.generate(request(FLUX, []));

        expect(JSON.parse(asked[0].init.body as string)).not.toHaveProperty('image_b64');
        expect(await readForm(new Response(asked[1].init.body as FormData))).toEqual({
          prompt: 'a lighthouse',
          width: '1024',
          height: '1024',
          steps: '4',
        });
      });
    });

    it('sends the same form through the binding of a Worker', async () => {
      type Multipart = { multipart: { body: ReadableStream; contentType: string } };
      const inputs: unknown[] = [];
      provider.setAiBinding({
        run: (_model, input) => {
          inputs.push(input);
          return Promise.resolve({ image: 'QUJD' });
        },
      });

      await provider.generate(request(FLUX, references));
      await provider.generate(request(LUCID, []));

      const { body, contentType } = (inputs[0] as Multipart).multipart;
      expect(contentType).toStartWith('multipart/form-data; boundary=');
      const form = new Response(body, { headers: { 'Content-Type': contentType } });
      expect(await readForm(form)).toEqual(FORM);
      expect(inputs[1]).toEqual({
        prompt: 'a lighthouse',
        width: 1024,
        height: 1024,
        num_steps: 4,
      });
    });
  });

  describe('transformResult', () => {
    type Transform = (
      result: unknown,
      model: string,
      request: unknown
    ) => { data: { b64Json?: string }[] };
    const run = (result: unknown) =>
      (provider as unknown as { transformResult: Transform }).transformResult(result, 'm', {
        prompt: 'p',
      });

    it('reads a direct image field', () => {
      expect(run({ image: 'abc' }).data[0].b64Json).toBe('abc');
    });

    it('reads a nested result.image field', () => {
      expect(run({ result: { image: 'nested' } }).data[0].b64Json).toBe('nested');
    });

    it('accepts a raw base64 string', () => {
      expect(run('rawb64').data[0].b64Json).toBe('rawb64');
    });

    it('base64-encodes a raw buffer', () => {
      expect(run(Buffer.from('hi')).data[0].b64Json).toBe(Buffer.from('hi').toString('base64'));
    });

    it('throws on an unexpected format', () => {
      expect(() => run({})).toThrow('unexpected response format');
      expect(() => run(null)).toThrow('unexpected response format');
    });
  });
});
