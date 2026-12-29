/**
 * Which text provider POST /api/v1/ai/text/optimize-image-prompt picks for the
 * configured model, and which server it then talks to.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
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
  'AI_OPENROUTER_API_KEY',
  'AI_OPENAI_ENDPOINT',
];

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

  describe('with an OpenAI-compatible server of its own', () => {
    const realFetch = globalThis.fetch;
    const calls: { url: string; key: string | null; model: string; input: string }[] = [];
    let answer = 'A castle at dusk';

    beforeAll(async () => {
      await configService.set(db, 'AI_TEXT_DEFAULT_PROVIDER', 'openai');
      await configService.set(db, 'AI_OPENAI_API_KEY', TEST_API_KEYS.OPENAI);
      await configService.set(db, 'AI_OPENAI_ENDPOINT', 'http://ollama.test:11434/v1/');
      // Every request that would leave this machine is noted and answered here
      globalThis.fetch = Object.assign(
        async (input: string | URL | Request, init?: RequestInit) => {
          const url = input instanceof Request ? input.url : String(input);
          if (new URL(url).hostname === '127.0.0.1' || new URL(url).hostname === 'localhost') {
            return realFetch(input, init);
          }
          const body = JSON.parse(init?.body as string) as {
            model: string;
            messages: { content: string }[];
          };
          calls.push({
            url,
            key: new Headers(init?.headers).get('authorization'),
            model: body.model,
            input: body.messages.at(-1)?.content ?? '',
          });
          return Response.json({ choices: [{ message: { content: answer } }] });
        },
        { preconnect: realFetch.preconnect }
      );
    });

    afterEach(() => {
      calls.length = 0;
      answer = 'A castle at dusk';
    });

    afterAll(() => {
      globalThis.fetch = realFetch;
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
          },
        ]);
      }
    );

    it("leaves out a reasoning model's thoughts", async () => {
      answer = '<think>Which castle?</think>\n\nA ruined castle';
      expect(await (await optimize()).json()).toMatchObject({ optimizedPrompt: 'A ruined castle' });

      answer = '<think>Which castle';
      expect((await optimize()).response.status).toBe(503);

      answer = '<think>Which castle?</think>\n<think>Or a tower';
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
