/**
 * Which text provider POST /api/v1/ai/text/optimize-image-prompt picks for the
 * configured model, and what it asks that provider for. Requests to a provider
 * are answered here; everything else goes to the test server.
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
  'AI_OPENAI_API_KEY',
  'AI_OPENROUTER_API_KEY',
  'AI_ANTHROPIC_API_KEY',
];

describe('Text Provider Inference', () => {
  const db = getDatabase();
  let client: TestClient;

  const optimize = () =>
    client.request('/api/v1/ai/text/optimize-image-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawInput: 'a castle' }),
    });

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
    const realFetch = globalThis.fetch;
    let requests: { host: string; body: Record<string, unknown> }[] = [];
    let fetchSpy: ReturnType<typeof spyOn>;

    beforeAll(async () => {
      await configService.set(db, 'AI_OPENAI_API_KEY', TEST_API_KEYS.OPENAI);
      await configService.set(db, 'AI_OPENROUTER_API_KEY', TEST_API_KEYS.GENERIC);
      await configService.set(db, 'AI_ANTHROPIC_API_KEY', TEST_API_KEYS.GENERIC);
      fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
        input: string | URL | Request,
        init?: RequestInit
      ) => {
        const { hostname } = new URL(input instanceof Request ? input.url : String(input));
        if (hostname === 'localhost' || hostname === '127.0.0.1') return realFetch(input, init);
        requests.push({ host: hostname, body: JSON.parse(String(init?.body)) });
        return Response.json(
          hostname === 'api.anthropic.com'
            ? {
                content: [
                  { type: 'thinking', thinking: '' },
                  { type: 'text', text: 'A castle at dawn' },
                ],
              }
            : { choices: [{ message: { content: 'A castle at dawn' } }] }
        );
      }) as typeof fetch);
    });

    afterEach(() => {
      requests = [];
    });

    afterAll(() => {
      fetchSpy.mockRestore();
    });

    it.each([
      ['openai', 'api.openai.com', 'gpt-6-luna', 'max_completion_tokens'],
      ['openrouter', 'openrouter.ai', 'openai/gpt-6-luna', 'max_tokens'],
      ['anthropic', 'api.anthropic.com', 'claude-haiku-5-5', 'max_tokens'],
    ])(
      'asks %s for a model of its own when none is chosen',
      async (provider, host, model, limit) => {
        await configService.set(db, 'AI_TEXT_IMAGE_PROMPT_MODEL', '');
        await configService.set(db, 'AI_TEXT_DEFAULT_PROVIDER', provider);

        const { response, json } = await optimize();

        expect(response.status).toBe(200);
        expect(await json()).toMatchObject({ optimizedPrompt: 'A castle at dawn' });
        expect(requests).toHaveLength(1);
        expect(requests[0].host).toBe(host);
        const { model: asked, system: _system, messages: _messages, ...rest } = requests[0].body;
        expect(asked).toBe(model);
        expect(rest).toEqual({ [limit]: 4000 });
      }
    );
  });
});
