/**
 * What an administrator saves and removes on the page AI Providers: where each
 * setting comes from, what is left once it is removed, and who still uses it.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import * as bcrypt from 'bcryptjs';
import { eq, inArray } from 'drizzle-orm';
import { getDatabase } from '../src/db/index';
import { config, CONFIG_KEYS, type ConfigKey } from '../src/db/schema/config';
import { users } from '../src/db/schema/index';
import { configService } from '../src/services/config.service';
import { imageGenerationService } from '../src/services/image-generation.service';
import { openAILintService } from '../src/services/openai-lint.service';
import {
  enablePasswordLoginForTests,
  startTestServer,
  stopTestServer,
  TestClient,
} from './server-test-helper';
import { TEST_API_KEYS, TEST_PASSWORDS } from './test-credentials';

const ADMIN = 'provider-settings-admin';
const WRITER = 'provider-settings-writer';
const OWN_SERVER = 'http://192.168.1.20:11434/v1';
const FROM_ENVIRONMENT = 'sk-from-the-environment';

const KEYS = [
  'AI_KILL_SWITCH',
  'AI_TEXT_ENABLED',
  'AI_TEXT_DEFAULT_PROVIDER',
  'AI_OPENAI_API_KEY',
  'AI_OPENAI_ENDPOINT',
  'AI_IMAGE_ENABLED',
  'AI_IMAGE_OPENAI_ENABLED',
  'AI_TEXT_OPENAI_ENABLED',
  'AI_ANTHROPIC_API_KEY',
  'AI_TEXT_ANTHROPIC_ENABLED',
  'AI_OPENROUTER_API_KEY',
  'AI_TEXT_OPENROUTER_ENABLED',
  'AI_SD_API_KEY',
  'AI_SD_ENDPOINT',
  'AI_IMAGE_SD_ENABLED',
  'AI_COMFYUI_API_KEY',
  'AI_COMFYUI_ENDPOINT',
  'AI_WORKERSAI_API_TOKEN',
  'AI_WORKERSAI_ACCOUNT_ID',
  'AI_IMAGE_WORKERSAI_ENABLED',
] as const satisfies readonly ConfigKey[];

interface Status {
  id: string;
  hasApiKey: boolean;
  apiKeySource?: string;
  missing?: string[];
  hasEndpoint?: boolean;
  endpoint?: string;
  endpointSource?: string;
  hasAccountId?: boolean;
  accountId?: string;
  accountIdSource?: string;
  imageEnabled?: boolean;
  textEnabled?: boolean;
}

describe('AI provider settings', () => {
  const db = getDatabase();
  const env = new Map(
    KEYS.map((key) => [CONFIG_KEYS[key].envVar, undefined as string | undefined])
  );
  let admin: TestClient;
  let writer: TestClient;

  const clear = () => db.delete(config).where(inArray(config.key, [...KEYS]));

  const send = async (method: 'PUT' | 'DELETE', path: string, body?: object) => {
    const { response } = await admin.request(`/api/v1/ai/providers/${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return response.status;
  };

  const status = async (id: string, client = admin): Promise<Status> => {
    const { json } = await client.request('/api/v1/ai/providers/status');
    const { providers } = (await json()) as { providers: Status[] };
    const found = providers.find((provider) => provider.id === id);
    if (!found) throw new Error(`There is no provider ${id}`);
    return found;
  };

  const stored = async (key: ConfigKey) =>
    (await db.select().from(config).where(eq(config.key, key))).length;

  /** Whether the app offers reviews, and whether the server makes them. */
  const reviews = async () => {
    const { json } = await writer.request('/api/v1/config/features');
    const { aiAutoReview } = (await json()) as { aiAutoReview: boolean };
    return [aiAutoReview, await openAILintService.isAiEnabled(db)];
  };

  const allowTexts = async (provider = 'openai') => {
    await configService.set(db, 'AI_KILL_SWITCH', 'false');
    await configService.set(db, 'AI_TEXT_ENABLED', 'true');
    await configService.set(db, 'AI_TEXT_DEFAULT_PROVIDER', provider);
  };

  beforeAll(async () => {
    const { baseUrl } = await startTestServer();
    await enablePasswordLoginForTests();
    const password = await bcrypt.hash(TEST_PASSWORDS.DEFAULT, 10);
    await db.delete(users).where(inArray(users.username, [ADMIN, WRITER]));
    await db.insert(users).values(
      [ADMIN, WRITER].map((username) => ({
        id: crypto.randomUUID(),
        username,
        password,
        approved: true,
        enabled: true,
        isAdmin: username === ADMIN,
      }))
    );
    admin = new TestClient(baseUrl);
    writer = new TestClient(baseUrl);
    expect(await admin.login(ADMIN, TEST_PASSWORDS.DEFAULT)).toBe(true);
    expect(await writer.login(WRITER, TEST_PASSWORDS.DEFAULT)).toBe(true);
  });

  beforeEach(async () => {
    for (const name of env.keys()) {
      env.set(name, process.env[name]);
      delete process.env[name];
    }
    await clear();
  });

  afterEach(async () => {
    for (const [name, value] of env) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await clear();
    imageGenerationService.invalidateConfiguration();
  });

  afterAll(async () => {
    await db.delete(users).where(inArray(users.username, [ADMIN, WRITER]));
    await stopTestServer();
  });

  it('says whether a key was saved here or comes from the environment', async () => {
    process.env.OPENAI_API_KEY = FROM_ENVIRONMENT;
    expect(await status('openai')).toMatchObject({ hasApiKey: true, apiKeySource: 'environment' });

    expect(await send('PUT', 'openai/key', { apiKey: TEST_API_KEYS.OPENAI })).toBe(200);
    expect(await status('openai')).toMatchObject({ hasApiKey: true, apiKeySource: 'database' });

    // The saved one goes, and the environment counts again.
    expect(await send('DELETE', 'openai/key')).toBe(200);
    expect(await stored('AI_OPENAI_API_KEY')).toBe(0);
    expect(await status('openai')).toMatchObject({ hasApiKey: true, apiKeySource: 'environment' });
  });

  describe('testing the connection', () => {
    const test = async (id: string, client = admin) => {
      const { response, json } = await client.request(`/api/v1/ai/providers/${id}/test`, {
        method: 'POST',
      });
      return { status: response.status, body: (await json()) as object };
    };

    it('asks the saved address with the saved key', async () => {
      const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch: ({ headers }) =>
          headers.get('authorization') === `Bearer ${TEST_API_KEYS.OPENAI}`
            ? Response.json({ data: [] })
            : new Response('', { status: 401 }),
      });
      try {
        await send('PUT', 'openai/endpoint', { endpoint: `http://127.0.0.1:${server.port}/v1` });
        await send('PUT', 'openai/key', { apiKey: TEST_API_KEYS.OPENAI });
        expect(await test('openai')).toEqual({ status: 200, body: { ok: true } });

        await send('PUT', 'openai/key', { apiKey: 'another' });
        expect(await test('openai')).toEqual({
          status: 200,
          body: { ok: false, problem: 'keyRefused', status: 401 },
        });
      } finally {
        await server.stop(true);
      }
    });

    it('is refused for a provider that is not there or not set up, and for others', async () => {
      expect((await test('nobody')).status).toBe(400);
      expect((await test('comfyui')).status).toBe(400);
      expect((await test('comfyui', writer)).status).toBe(403);
    });
  });

  it('leaves nothing of a deleted key when the environment has none', async () => {
    await send('PUT', 'openai/key', { apiKey: TEST_API_KEYS.OPENAI });
    await send('DELETE', 'openai/key');

    const openai = await status('openai');
    expect(openai.hasApiKey).toBe(false);
    expect(openai.apiKeySource).toBeUndefined();
    expect(openai.missing).toEqual(['apiKey']);
  });

  it('takes the empty value that Delete Key used to store for no key, everywhere', async () => {
    process.env.OPENAI_API_KEY = FROM_ENVIRONMENT;
    await allowTexts();
    expect(await reviews()).toEqual([true, true]);

    await configService.set(db, 'AI_OPENAI_API_KEY', '');

    expect(await reviews()).toEqual([false, false]);
    expect(await status('openai')).toMatchObject({ hasApiKey: false, missing: ['apiKey'] });
    const { response } = await admin.request('/api/v1/ai/providers/openai/models');
    expect(response.status).toBe(400);
  });

  it('shows the address of an own server to administrators only, and removes it', async () => {
    expect(await send('PUT', 'openai/endpoint', { endpoint: ` ${OWN_SERVER} ` })).toBe(200);
    expect(await status('openai')).toMatchObject({
      hasEndpoint: true,
      endpoint: OWN_SERVER,
      endpointSource: 'database',
    });
    const seenByWriter = await status('openai', writer);
    expect(seenByWriter.hasEndpoint).toBe(true);
    expect(seenByWriter.endpoint).toBeUndefined();

    expect(await send('PUT', 'openai/endpoint', { endpoint: '' })).toBe(200);
    expect(await stored('AI_OPENAI_ENDPOINT')).toBe(0);
    const openai = await status('openai');
    expect(openai.hasEndpoint).toBe(false);
    expect(openai.endpoint).toBeUndefined();
  });

  it('shows the account to administrators only, and removes it', async () => {
    process.env.WORKERSAI_ACCOUNT_ID = 'account-of-the-environment';
    await send('PUT', 'workersai/account-id', { accountId: 'saved-account' });
    expect(await status('workersai')).toMatchObject({
      hasAccountId: true,
      accountId: 'saved-account',
      accountIdSource: 'database',
    });
    expect((await status('workersai', writer)).accountId).toBeUndefined();

    await send('PUT', 'workersai/account-id', { accountId: '' });
    expect(await status('workersai')).toMatchObject({
      hasAccountId: true,
      accountId: 'account-of-the-environment',
      accountIdSource: 'environment',
    });
  });

  it('refuses a key of blanks', async () => {
    expect(await send('PUT', 'openai/key', { apiKey: '  ' })).toBe(400);
    expect(await stored('AI_OPENAI_API_KEY')).toBe(0);
  });

  it('says what each provider still needs, and turns it on once it has that', async () => {
    const states = async () => {
      const [sd, workersai] = [await status('stable-diffusion'), await status('workersai')];
      return [sd.missing, sd.imageEnabled, workersai.missing, workersai.imageEnabled];
    };
    expect(await states()).toEqual([['endpoint'], false, ['apiKey', 'accountId'], false]);

    await send('PUT', 'workersai/key', { apiKey: TEST_API_KEYS.GENERIC });
    expect(await states()).toEqual([['endpoint'], false, ['accountId'], false]);

    // Stable Diffusion on a machine of one's own asks for no key.
    await send('PUT', 'stable-diffusion/endpoint', { endpoint: 'http://192.168.1.20:7860' });
    await send('PUT', 'workersai/account-id', { accountId: 'account' });
    expect(await states()).toEqual([[], true, [], true]);

    await send('PUT', 'stable-diffusion/image-enabled', { enabled: false });
    expect((await status('stable-diffusion')).imageEnabled).toBe(false);
  });

  describe('switches', () => {
    it('stop the texts without the pictures, and the pictures without the texts', async () => {
      const uses = async () => {
        const { imageEnabled, textEnabled } = await status('openai');
        const { json } = await writer.request('/api/v1/config/features');
        const offered = (await json()) as { aiAutoReview: boolean; aiImageGeneration: boolean };
        return {
          pictures: [imageEnabled, offered.aiImageGeneration],
          texts: [textEnabled, offered.aiAutoReview, await openAILintService.isAiEnabled(db)],
        };
      };
      const ON = [true, true, true];
      const OFF = [false, false, false];
      await allowTexts();
      await configService.set(db, 'AI_IMAGE_ENABLED', 'true');
      await send('PUT', 'openai/key', { apiKey: TEST_API_KEYS.OPENAI });
      // Nobody has touched them: with the key they are on.
      expect(await uses()).toEqual({ pictures: [true, true], texts: ON });

      expect(await send('PUT', 'openai/text-enabled', { enabled: false })).toBe(200);
      expect(await uses()).toEqual({ pictures: [true, true], texts: OFF });

      await send('PUT', 'openai/text-enabled', { enabled: true });
      await send('PUT', 'openai/image-enabled', { enabled: false });
      expect(await uses()).toEqual({ pictures: [false, false], texts: ON });
    });

    it('stop one provider and not the others', async () => {
      await send('PUT', 'openai/key', { apiKey: TEST_API_KEYS.OPENAI });
      await send('PUT', 'anthropic/key', { apiKey: TEST_API_KEYS.GENERIC });
      expect(await send('PUT', 'anthropic/text-enabled', { enabled: false })).toBe(200);

      await allowTexts('anthropic');
      expect(await reviews()).toEqual([false, false]);
      await allowTexts('openai');
      expect(await reviews()).toEqual([true, true]);

      expect((await status('anthropic')).textEnabled).toBe(false);
      expect(await send('PUT', 'anthropic/text-enabled', { enabled: true })).toBe(200);
      await allowTexts('anthropic');
      expect(await reviews()).toEqual([true, true]);
    });

    it('can be set in the environment', async () => {
      process.env.OPENAI_API_KEY = FROM_ENVIRONMENT;
      process.env.AI_TEXT_OPENAI_ENABLED = 'false';
      await allowTexts();

      expect((await status('openai')).textEnabled).toBe(false);
      expect(await reviews()).toEqual([false, false]);
    });

    it('are off as long as the provider has no key', async () => {
      await allowTexts();
      expect((await status('openai')).textEnabled).toBe(false);
      expect(await reviews()).toEqual([false, false]);

      // The key is what makes the difference, also when the switch was used.
      await send('PUT', 'openai/text-enabled', { enabled: true });
      expect(await reviews()).toEqual([false, false]);
    });

    it('exist only for what a provider can do', async () => {
      expect((await status('anthropic')).imageEnabled).toBeUndefined();
      expect((await status('falai')).textEnabled).toBeUndefined();
      expect(await send('PUT', 'anthropic/image-enabled', { enabled: true })).toBe(400);
      expect(await send('PUT', 'falai/text-enabled', { enabled: true })).toBe(400);
      expect(await send('PUT', 'nobody/text-enabled', { enabled: true })).toBe(400);
    });

    it('are for administrators', async () => {
      const { response } = await writer.request('/api/v1/ai/providers/openai/text-enabled', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      expect(response.status).toBe(403);
      expect(await stored('AI_TEXT_OPENAI_ENABLED')).toBe(0);
    });
  });

  describe('lists of models', () => {
    let asked: { url: string; key: string | null }[];
    let fetchSpy: ReturnType<typeof spyOn>;

    beforeEach(() => {
      const realFetch = globalThis.fetch;
      asked = [];
      fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
        input: string | URL | Request,
        init?: RequestInit
      ) => {
        const url = String(input instanceof Request ? input.url : input);
        if (!url.endsWith('/models') || url.includes('/api/v1/ai/')) return realFetch(input, init);
        asked.push({ url, key: new Headers(init?.headers).get('Authorization') });
        return Response.json({ data: [{ id: `model of ${new URL(url).host}` }] });
      }) as typeof fetch);
    });

    afterEach(() => fetchSpy.mockRestore());

    const models = async (path: string) => {
      const { response, json } = await admin.request(`/api/v1/ai/providers/${path}`);
      const { models: list = [] } = (await json()) as { models?: { id: string }[] };
      return [response.status, ...list.map((model) => model.id)];
    };

    it('come from the address that is set now, whichever copy of the server saved it', async () => {
      await configService.set(db, 'AI_OPENAI_API_KEY', TEST_API_KEYS.OPENAI);
      expect(await models('openai/models')).toEqual([200, 'model of api.openai.com']);
      expect(await models('openai/models')).toEqual([200, 'model of api.openai.com']);

      // As another copy of the server does it: this one hears nothing of it.
      await configService.set(db, 'AI_OPENAI_ENDPOINT', OWN_SERVER);
      expect(await models('openai/models')).toEqual([200, 'model of 192.168.1.20:11434']);

      await configService.set(db, 'AI_OPENAI_API_KEY', TEST_API_KEYS.GENERIC);
      await models('openai/models');
      expect(asked.map(({ url, key }) => [new URL(url).host, key])).toEqual([
        ['api.openai.com', `Bearer ${TEST_API_KEYS.OPENAI}`],
        ['192.168.1.20:11434', `Bearer ${TEST_API_KEYS.OPENAI}`],
        ['192.168.1.20:11434', `Bearer ${TEST_API_KEYS.GENERIC}`],
      ]);
    });

    it("are read anew from a server of one's own, where models come and go", async () => {
      await configService.set(db, 'AI_OPENAI_API_KEY', TEST_API_KEYS.OPENAI);
      await configService.set(db, 'AI_OPENAI_ENDPOINT', OWN_SERVER);

      await models('openai/models');
      await models('openai/models');

      expect(asked).toHaveLength(2);
    });

    it('of OpenAI are read once, for texts and for images', async () => {
      // A key that no other test has asked OpenAI with
      await configService.set(db, 'AI_OPENAI_API_KEY', TEST_API_KEYS.GENERIC);

      await models('openai/image-models');
      await models('openai/models');

      expect(asked.map(({ url }) => url)).toEqual(['https://api.openai.com/v1/models']);
    });

    it('are gone with the key', async () => {
      await configService.set(db, 'AI_OPENROUTER_API_KEY', TEST_API_KEYS.GENERIC);
      expect(await models('openrouter/models')).toEqual([200, 'model of openrouter.ai']);

      await configService.delete(db, 'AI_OPENROUTER_API_KEY');
      expect(await models('openrouter/models')).toEqual([400]);
    });
  });

  describe("a list of models that doesn't come", () => {
    const answers: Record<string, () => Response | Promise<Response>> = {
      '/v1/models': () => Response.json({ object: 'list', data: [{ id: 'llama3.1:8b' }] }),
      '/empty/models': () => Response.json({ object: 'list', data: null }),
      '/ollama/models': () => Response.json({ models: [{ name: 'phi4:latest' }] }),
      '/page/models': () => new Response('<h1>Hello</h1>'),
      '/polite/models': () => Response.json({ error: 'Unexpected endpoint' }),
      '/silent/models': () => new Promise(() => {}),
    };
    let own: ReturnType<typeof Bun.serve>;
    let timeoutSpy: ReturnType<typeof spyOn>;

    beforeAll(() => {
      own = Bun.serve({
        port: 0,
        fetch: (request) =>
          answers[new URL(request.url).pathname]?.() ??
          new Response('404 page not found', { status: 404 }),
      });
    });

    beforeEach(async () => {
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      timeoutSpy = spyOn(AbortSignal, 'timeout').mockImplementation((ms) => timeout(ms / 50));
      await configService.set(db, 'AI_OPENAI_API_KEY', TEST_API_KEYS.OPENAI);
    });

    afterEach(() => timeoutSpy.mockRestore());

    afterAll(() => own.stop(true));

    const listOf = async (address: string) => {
      await configService.set(db, 'AI_OPENAI_ENDPOINT', address);
      const { response, json } = await admin.request('/api/v1/ai/providers/openai/models');
      return [response.status, await json()];
    };

    it.each([
      ['', 'The server answered 404 Not Found.'],
      ['/page', 'The server answered without a list of models.'],
      ['/polite', 'The server answered without a list of models.'],
      ['/silent', 'The server gave no answer within 5 seconds.'],
    ])('has a reason, at the address %p', async (path, error) => {
      expect(await listOf(`${own.url.origin}${path}`)).toEqual([502, { error }]);
    });

    it('has a reason when nothing is there', async () => {
      const nobody = Bun.serve({ port: 0, fetch: () => new Response() });
      const address = nobody.url.origin;
      await nobody.stop(true);

      expect(await listOf(address)).toEqual([502, { error: "The server can't be reached." }]);
    });

    it.each([
      ['/v1', ['llama3.1:8b']],
      ['/empty', []],
      ['/ollama', ['phi4:latest']],
    ])('is another matter than the one at %p', async (path, ids) => {
      expect(await listOf(`${own.url.origin}${path}`)).toEqual([
        200,
        {
          models: ids.map((id) => ({ id, name: id })),
          cached: false,
          lastUpdated: expect.any(String),
        },
      ]);
    });
  });

  describe('the models that make images', () => {
    type Answer = (init?: RequestInit) => Response | Promise<Response>;
    let service: Answer;
    let fetchSpy: ReturnType<typeof spyOn>;
    let timeoutSpy: ReturnType<typeof spyOn>;

    beforeEach(async () => {
      const realFetch = globalThis.fetch;
      fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
        input: string | URL | Request,
        init?: RequestInit
      ) => {
        const { hostname } = new URL(input instanceof Request ? input.url : input);
        return /^(?:localhost|127\.0\.0\.1)$/.test(hostname)
          ? realFetch(input, init)
          : service(init);
      }) as typeof fetch);
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      timeoutSpy = spyOn(AbortSignal, 'timeout').mockImplementation((ms) => timeout(ms / 50));
      await configService.set(db, 'AI_WORKERSAI_API_TOKEN', TEST_API_KEYS.GENERIC);
      await configService.set(db, 'AI_WORKERSAI_ACCOUNT_ID', 'account');
    });

    afterEach(() => {
      fetchSpy.mockRestore();
      timeoutSpy.mockRestore();
    });

    const ask = async (path: string) => {
      const { response, json } = await admin.request(`/api/v1/ai/providers/${path}`);
      return [response.status, await json()];
    };

    const refuse: Answer = () => new Response('no', { status: 401, statusText: 'Unauthorized' });
    const keepSilent: Answer = (init) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });

    it.each([
      ['openrouter/image-models', refuse, 'OpenRouter answered 401 Unauthorized.'],
      ['openrouter/image-models', keepSilent, 'OpenRouter gave no answer within 15 seconds.'],
      ['falai/models?q=flux', refuse, 'Fal.ai answered 401 Unauthorized.'],
      ['falai/models?q=flux', keepSilent, 'Fal.ai gave no answer within 15 seconds.'],
      ['workersai/image-models', refuse, 'Workers AI API error: HTTP 401'],
      ['workersai/image-models', keepSilent, expect.stringContaining('timed out')],
    ])('have a reason when %s fails (%p)', async (path, answer, error) => {
      service = answer;
      expect(await ask(path)).toEqual([502, { error }]);
    });

    it('are those of OpenRouter that put out images', async () => {
      const models = [
        ['writer', ['text'], ['text']],
        ['painter', ['text'], ['image']],
        ['editor', ['text', 'image'], ['text', 'image']],
      ].map(([slug, input_modalities, output_modalities]) => ({
        slug,
        name: slug,
        input_modalities,
        output_modalities,
      }));
      service = () => Response.json({ data: models });

      expect(await ask('openrouter/image-models')).toEqual([
        200,
        {
          models: [
            { id: 'editor', name: 'editor', provider: 'openrouter', supportsImageInput: true },
            { id: 'painter', name: 'painter', provider: 'openrouter', supportsImageInput: false },
          ],
          cached: false,
          lastUpdated: expect.any(String),
        },
      ]);
    });
  });

  describe('the image models of an OpenAI-compatible server', () => {
    let asked: string[];
    let answers: Record<string, () => Response | Promise<Response>>;
    let own: ReturnType<typeof Bun.serve>;

    beforeEach(async () => {
      asked = [];
      answers = {};
      own = Bun.serve({
        port: 0,
        fetch: ({ url }) => {
          const path = new URL(url).pathname;
          asked.push(path);
          return answers[path]?.() ?? new Response('404 page not found', { status: 404 });
        },
      });
      await configService.set(db, 'AI_OPENAI_API_KEY', TEST_API_KEYS.OPENAI);
      await configService.set(db, 'AI_OPENAI_ENDPOINT', `${own.url.origin}/v1/`);
    });

    afterEach(() => own.stop(true));

    const list = async (client = admin) => {
      const { response, json } = await client.request('/api/v1/ai/providers/openai/image-models');
      return [response.status, await json()];
    };

    /** The models that are listed, or the reason why none are. */
    const listed = async () => {
      const [, { models, error }] = (await list()) as [
        number,
        { models?: object[]; error?: string },
      ];
      return models?.map((model) => ({ ...model, provider: undefined })) ?? error;
    };

    /** A model in Open WebUI's list. */
    const model = (connection: string, id: string, can: object = {}) => ({
      id: `${connection}:${id}`,
      name: id || `The ${connection}`,
      model: id,
      connection_id: connection,
      connection_name: `The ${connection}`,
      image_generation: true,
      image_edit: false,
      ...can,
    });

    it('are those that Open WebUI has besides its chat models', async () => {
      answers['/v1/models'] = () => Response.json({ data: [{ id: 'llama3.1:8b' }] });
      answers['/v1/images/models'] = () =>
        Response.json([
          model('tower', 'flux-dev'),
          model('laptop', 'flux-dev', { image_edit: true }),
          model('old', ''),
          model('tower', 'retouch', { image_generation: false, image_edit: true }),
        ]);

      const provider = 'openai';
      expect(await list()).toEqual([
        200,
        {
          models: [
            // Its own ID is enough for the first one. The next needs the connection's as well.
            {
              id: 'flux-dev',
              name: 'flux-dev',
              description: 'The tower',
              supportsImageInput: false,
            },
            {
              id: 'laptop:flux-dev',
              name: 'flux-dev',
              description: 'The laptop',
              supportsImageInput: true,
            },
            { id: 'old:', name: 'The old', description: 'The old', supportsImageInput: false },
          ].map((entry) => ({ ...entry, provider })),
          cached: false,
          lastUpdated: expect.any(String),
        },
      ]);
      expect(asked).toEqual(['/v1/images/models']);
    });

    it('are those of an older Open WebUI, which only gives names', async () => {
      const models = [{ id: 'sd_xl_base_1.0.safetensors', name: 'SDXL' }];
      answers['/v1/images/models'] = () => Response.json(models);

      expect(await listed()).toEqual(models);
    });

    it('have a reason when Open WebUI offers none', async () => {
      answers['/v1/models'] = () => Response.json({ data: [{ id: 'llama3.1:8b' }] });
      answers['/v1/images/models'] = () => Response.json([]);

      expect(await listed()).toBe(
        'The server offers no models for images to the account of this API key, or image generation is off there.'
      );
    });

    it.each([
      ['refuses', () => new Response('404 page not found', { status: 404 })],
      ['answers politely', () => Response.json({ error: 'Unexpected endpoint' })],
      ['shows a page', () => new Response('<h1>Hello</h1>')],
    ])('are looked for among all others when the server %s', async (_how, answer) => {
      answers['/v1/images/models'] = answer;
      const ids = ['llama3.1:8b', 'my-flux'];
      answers['/v1/models'] = () => Response.json({ data: ids.map((id) => ({ id })) });
      expect(await listed()).toEqual(ids.map((id) => ({ id, name: id })));

      ids.push('gpt-image-9');
      expect(await listed()).toEqual([{ id: 'gpt-image-9', name: 'gpt-image-9' }]);
    });

    it('have a reason after one look at a silent server', async () => {
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      const timeoutSpy = spyOn(AbortSignal, 'timeout').mockImplementation((ms) => timeout(ms / 50));
      answers['/v1/images/models'] = () => new Promise(() => {});
      try {
        expect(await listed()).toBe('The server gave no answer within 5 seconds.');
        expect(asked).toEqual(['/v1/images/models']);
      } finally {
        timeoutSpy.mockRestore();
      }
    });

    it('are for administrators, and need the key', async () => {
      expect((await list(writer))[0]).toBe(403);
      await configService.delete(db, 'AI_OPENAI_API_KEY');
      expect((await list())[0]).toBe(400);
      expect(asked).toEqual([]);
    });
  });

  describe('the models of the WebUI', () => {
    let asked: { path: string; authorization: string | null }[];
    let webUi: ReturnType<typeof Bun.serve>;

    beforeEach(() => {
      asked = [];
      webUi = Bun.serve({
        port: 0,
        fetch: ({ url, headers }) => {
          const path = new URL(url).pathname;
          asked.push({ path, authorization: headers.get('Authorization') });
          return path === '/sdapi/v1/sd-models'
            ? Response.json([
                {
                  title: 'sd_xl_base_1.0.safetensors [31e35c80fc]',
                  model_name: 'sd_xl_base_1.0',
                  hash: '31e35c80fc',
                  filename: '/models/sd_xl_base_1.0.safetensors',
                },
                { title: 'dreamshaper_8.safetensors', model_name: 'dreamshaper_8' },
              ])
            : Response.json({ detail: 'Not Found' }, { status: 404 });
        },
      });
    });

    afterEach(() => webUi.stop(true));

    const list = async (client = admin) => {
      const { response, json } = await client.request(
        '/api/v1/ai/providers/stable-diffusion/models'
      );
      return [response.status, await json()];
    };

    it('are listed by the names that a profile takes, read anew each time', async () => {
      await configService.set(db, 'AI_SD_ENDPOINT', webUi.url.origin);
      const models = ['dreamshaper_8', 'sd_xl_base_1.0'].map((id) => ({
        id,
        name: id,
        provider: 'stable-diffusion',
      }));

      expect(await list()).toEqual([200, { models, cached: false }]);
      expect(await list()).toEqual([200, { models, cached: false }]);
      expect(asked).toEqual([
        { path: '/sdapi/v1/sd-models', authorization: null },
        { path: '/sdapi/v1/sd-models', authorization: null },
      ]);
    });

    it.each([
      [TEST_API_KEYS.GENERIC, `Bearer ${TEST_API_KEYS.GENERIC}`],
      // As in --api-auth of the WebUI
      ['ann:pass word', `Basic ${btoa('ann:pass word')}`],
    ])('are asked for with the key %p', async (key, authorization) => {
      await configService.set(db, 'AI_SD_ENDPOINT', webUi.url.origin);
      await configService.set(db, 'AI_SD_API_KEY', key);

      expect((await list())[0]).toBe(200);
      expect(asked).toEqual([{ path: '/sdapi/v1/sd-models', authorization }]);
    });

    it('are for administrators: other people could learn about the network from it', async () => {
      await configService.set(db, 'AI_SD_ENDPOINT', webUi.url.origin);

      expect((await list(writer))[0]).toBe(403);
      expect(asked).toEqual([]);
    });

    it('have a reason when they are missing', async () => {
      expect(await list()).toEqual([400, { error: 'Stable Diffusion endpoint not configured' }]);

      await configService.set(db, 'AI_SD_ENDPOINT', `${webUi.url.origin}/elsewhere`);
      expect(await list()).toEqual([502, { error: 'Stable Diffusion answered 404 Not Found.' }]);
    });
  });
});
