/**
 * Which text provider POST /api/v1/ai/text/optimize-image-prompt picks for the
 * configured model, which server it then talks to, and what it asks for.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { getDatabase } from '../src/db/index';
import type { ConfigKey } from '../src/db/schema/config';
import { users } from '../src/db/schema/index';
import { configService } from '../src/services/config.service';
import {
  enablePasswordLoginForTests,
  startTestServer,
  stopTestServer,
  TestClient,
} from './server-test-helper';
import { TEST_API_KEYS, TEST_PASSWORDS } from './test-credentials';

const USERNAME = 'textprovider-user';
const CONFIG_KEYS: ConfigKey[] = [
  'AI_KILL_SWITCH',
  'AI_TEXT_ENABLED',
  'AI_TEXT_IMAGE_PROMPT_MODEL',
  'AI_TEXT_DEFAULT_PROVIDER',
  'AI_TEXT_LINT_MODEL',
  'AI_OPENAI_API_KEY',
  'AI_OPENAI_ENDPOINT',
  'AI_OPENROUTER_API_KEY',
  'AI_ANTHROPIC_API_KEY',
  'AI_TEXT_ANTHROPIC_ENABLED',
  'AI_TEXT_ANTHROPIC_MODELS',
];

/**
 * Notes and answers every request of a `describe` that would leave this
 * machine. Everything else goes to the test server.
 */
function answerForProviders() {
  const realFetch = globalThis.fetch;
  const usual = 'A castle at dusk';
  const calls: {
    url: string;
    key: string | null;
    model: string;
    input: string;
    /** What the request holds besides the model and the texts. */
    rest: Record<string, unknown>;
  }[] = [];
  const standIn = { calls, answer: usual };
  let fetchSpy: ReturnType<typeof spyOn>;

  beforeAll(() => {
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: string | URL | Request,
      init?: RequestInit
    ) => {
      const url = input instanceof Request ? input.url : String(input);
      const { hostname } = new URL(url);
      if (hostname === '127.0.0.1' || hostname === 'localhost') return realFetch(input, init);

      const headers = new Headers(init?.headers);
      const {
        model,
        messages,
        system: _system,
        ...rest
      } = JSON.parse(init?.body as string) as {
        model: string;
        messages: { content: string }[];
        system?: string;
      };
      calls.push({
        url,
        key: headers.get('authorization') ?? headers.get('x-api-key'),
        model,
        input: messages.at(-1)?.content ?? '',
        rest,
      });
      const text = standIn.answer;
      return Response.json(
        hostname === 'api.anthropic.com'
          ? {
              content: [
                { type: 'thinking', thinking: '' },
                { type: 'text', text },
              ],
            }
          : { choices: [{ message: { content: text } }] }
      );
    }) as typeof fetch);
  });

  afterEach(() => {
    calls.length = 0;
    standIn.answer = usual;
  });

  afterAll(() => {
    fetchSpy.mockRestore();
  });

  return standIn;
}

describe('Text Provider Inference', () => {
  const db = getDatabase();
  let client: TestClient;

  beforeAll(async () => {
    const { baseUrl } = await startTestServer();
    await enablePasswordLoginForTests();
    await db.delete(users).where(eq(users.username, USERNAME));
    await db.insert(users).values({
      id: crypto.randomUUID(),
      username: USERNAME,
      password: await bcrypt.hash(TEST_PASSWORDS.DEFAULT, 10),
      approved: true,
      enabled: true,
    });
    client = new TestClient(baseUrl);
    expect(await client.login(USERNAME, TEST_PASSWORDS.DEFAULT)).toBe(true);
    await configService.set(db, 'AI_KILL_SWITCH', 'false');
    await configService.set(db, 'AI_TEXT_ENABLED', 'true');
  });

  afterAll(async () => {
    for (const key of CONFIG_KEYS) await configService.delete(db, key);
    await db.delete(users).where(eq(users.username, USERNAME));
    await stopTestServer();
  });

  const optimize = () =>
    client.request('/api/v1/ai/text/optimize-image-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawInput: 'a castle' }),
    });

  /** Whether the app offers to improve prompts. */
  const offered = async () => {
    const { json } = await client.request('/api/v1/config/features');
    return ((await json()) as { aiImagePrompt: boolean }).aiImagePrompt;
  };

  it("is offered with the key of the prompt model's provider, not the default one", async () => {
    await configService.set(db, 'AI_TEXT_IMAGE_PROMPT_MODEL', 'qwen/qwen3-8b');
    await configService.set(db, 'AI_TEXT_DEFAULT_PROVIDER', 'anthropic');
    expect(await offered()).toBe(false);
    await configService.set(db, 'AI_OPENROUTER_API_KEY', TEST_API_KEYS.OPENAI);
    expect(await offered()).toBe(true);
    await configService.set(db, 'AI_KILL_SWITCH', 'true');
    expect(await offered()).toBe(false);
    await configService.set(db, 'AI_KILL_SWITCH', 'false');
    await configService.delete(db, 'AI_OPENROUTER_API_KEY');
  });

  // No provider has a key here, so the route answers with the name of the
  // provider it chose and calls nothing.
  it.each([
    ['anthropic/claude-3-haiku', 'openai', 'openrouter'],
    ['claude-3-opus', 'openai', 'anthropic'],
    ['gpt-4o', 'anthropic', 'openai'],
    ['o1-preview', 'anthropic', 'openai'],
    ['some-custom-model', 'openai', 'openai'],
    ['some-custom-model', 'anthropic', 'anthropic'],
  ])('sends %s (default provider %s) to %s', async (model, defaultProvider, provider) => {
    await configService.set(db, 'AI_TEXT_IMAGE_PROMPT_MODEL', model);
    await configService.set(db, 'AI_TEXT_DEFAULT_PROVIDER', defaultProvider);

    const { response, json } = await optimize();

    expect(response.status).toBe(503);
    expect(await json()).toEqual({ error: `${provider} API key not configured` });
  });

  describe('with a key for every provider', () => {
    const providers = answerForProviders();
    const keys: ConfigKey[] = [
      'AI_OPENAI_API_KEY',
      'AI_OPENROUTER_API_KEY',
      'AI_ANTHROPIC_API_KEY',
    ];

    beforeAll(async () => {
      for (const key of keys) await configService.set(db, key, TEST_API_KEYS.GENERIC);
    });

    afterAll(async () => {
      for (const key of keys) await configService.delete(db, key);
    });

    it.each([
      [
        'openai',
        'https://api.openai.com/v1/chat/completions',
        'gpt-6-luna',
        'max_completion_tokens',
      ],
      [
        'openrouter',
        'https://openrouter.ai/api/v1/chat/completions',
        'openai/gpt-6-luna',
        'max_tokens',
      ],
      ['anthropic', 'https://api.anthropic.com/v1/messages', 'claude-haiku-5-5', 'max_tokens'],
    ])(
      'asks %s for a model of its own when none is chosen',
      async (provider, url, model, limit) => {
        await configService.delete(db, 'AI_TEXT_IMAGE_PROMPT_MODEL');
        await configService.set(db, 'AI_TEXT_DEFAULT_PROVIDER', provider);
        expect(await offered()).toBe(true);

        const { response, json } = await optimize();

        expect(response.status).toBe(200);
        expect(await json()).toMatchObject({ optimizedPrompt: 'A castle at dusk' });
        expect(providers.calls).toHaveLength(1);
        expect(providers.calls[0]).toMatchObject({ url, model, input: 'a castle' });
        expect(providers.calls[0].key).toContain(TEST_API_KEYS.GENERIC);
        expect(providers.calls[0].rest).toEqual({ [limit]: 4000 });
      }
    );

    it('sends nothing to a provider that is switched off for texts', async () => {
      await configService.set(db, 'AI_TEXT_DEFAULT_PROVIDER', 'anthropic');
      await configService.set(db, 'AI_TEXT_ANTHROPIC_ENABLED', 'false');
      expect(await offered()).toBe(false);

      const { response, json } = await optimize();

      expect(response.status).toBe(503);
      expect(await json()).toEqual({ error: 'anthropic is switched off for text generation' });
      expect(providers.calls).toEqual([]);
    });

    it('says which providers may get texts, and the models of each', async () => {
      const model = { id: 'own-model', name: 'Own model', provider: 'anthropic', maxTokens: 1 };
      await configService.set(db, 'AI_TEXT_ANTHROPIC_ENABLED', 'false');
      await configService.set(db, 'AI_TEXT_ANTHROPIC_MODELS', JSON.stringify([model]));
      await configService.set(db, 'AI_OPENROUTER_API_KEY', '');

      const { json } = await client.request('/api/v1/ai/text/status');
      const status = (await json()) as {
        available: boolean;
        providers: { type: string; available: boolean; enabled: boolean; models: unknown[] }[];
      };

      expect(status.available).toBe(true);
      expect(status.providers.map((p) => [p.type, p.available, p.enabled])).toEqual([
        ['openai', true, true],
        ['openrouter', false, false],
        ['anthropic', true, false],
      ]);
      expect(status.providers[2].models).toEqual([model]);
    });
  });

  describe('with an OpenAI-compatible server of its own', () => {
    const server = answerForProviders();
    const { calls } = server;

    beforeAll(async () => {
      await configService.set(db, 'AI_TEXT_DEFAULT_PROVIDER', 'openai');
      await configService.set(db, 'AI_OPENAI_API_KEY', TEST_API_KEYS.OPENAI);
      await configService.set(db, 'AI_OPENAI_ENDPOINT', 'http://ollama.test:11434/v1/');
    });

    it.each(['llama3.2', 'qwen/qwen3-8b', 'gpt-oss:20b', 'claude-distill'])(
      'sends the key and the text for %s to that server and nowhere else',
      async (model) => {
        await configService.set(db, 'AI_TEXT_IMAGE_PROMPT_MODEL', model);

        const { response, json } = await optimize();

        expect(response.status).toBe(200);
        expect(await json()).toMatchObject({ optimizedPrompt: 'A castle at dusk' });
        expect(calls).toEqual([
          {
            url: 'http://ollama.test:11434/v1/chat/completions',
            key: `Bearer ${TEST_API_KEYS.OPENAI}`,
            model,
            input: 'a castle',
            rest: {},
          },
        ]);
      }
    );

    it("leaves out a reasoning model's thoughts", async () => {
      server.answer = '<think>Which castle?</think>\n\nA ruined castle';
      expect(await (await optimize()).json()).toMatchObject({ optimizedPrompt: 'A ruined castle' });

      server.answer = '<think>Which castle';
      expect((await optimize()).response.status).toBe(503);

      server.answer = '<think>Which castle?</think>\n<think>Or a tower';
      expect((await optimize()).response.status).toBe(503);
    });

    it('uses the Auto-Review model, or asks for one to be chosen', async () => {
      await configService.delete(db, 'AI_TEXT_IMAGE_PROMPT_MODEL');
      await configService.set(db, 'AI_TEXT_LINT_MODEL', 'mistral');
      await optimize();
      expect(calls.map((call) => call.model)).toEqual(['mistral']);
      expect(await offered()).toBe(true);

      await configService.delete(db, 'AI_TEXT_LINT_MODEL');
      const { response, json } = await optimize();
      expect(response.status).toBe(503);
      expect(((await json()) as { error: string }).error).toContain('No model is chosen');
      expect(calls).toHaveLength(1);
      expect(await offered()).toBe(false);
    });
  });
});
