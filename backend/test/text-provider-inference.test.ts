/**
 * Which text provider POST /api/v1/ai/text/optimize-image-prompt picks for the
 * configured model. No provider has a key here, so the route answers with the
 * name of the provider it chose and calls nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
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
import { TEST_PASSWORDS } from './test-credentials';

const USERNAME = 'textprovider-user';
const CONFIG_KEYS: ConfigKey[] = [
  'AI_KILL_SWITCH',
  'AI_TEXT_ENABLED',
  'AI_TEXT_IMAGE_PROMPT_MODEL',
  'AI_TEXT_DEFAULT_PROVIDER',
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

    const { response, json } = await client.request('/api/v1/ai/text/optimize-image-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawInput: 'a castle' }),
    });

    expect(response.status).toBe(503);
    expect(await json()).toEqual({ error: `${provider} API key not configured` });
  });
});
