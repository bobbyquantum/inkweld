/**
 * POST /api/v1/ai/image/generate-stream, and what the generation service makes
 * of keys and addresses that are added and removed while the server runs.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { getDatabase } from '../src/db/index';
import type { ConfigKey } from '../src/db/schema/config';
import { users } from '../src/db/schema/index';
import { configService } from '../src/services/config.service';
import { imageAuditService } from '../src/services/image-audit.service';
import { imageGenerationService } from '../src/services/image-generation.service';
import { imageProfileService } from '../src/services/image-profile.service';
import {
  enablePasswordLoginForTests,
  startTestServer,
  stopTestServer,
  TestClient,
} from './server-test-helper';
import { TEST_API_KEYS, TEST_PASSWORDS } from './test-credentials';

const USERNAME = 'aiimg-stream-user';
const PROFILE_ID = '33333333-3333-4333-8333-333333333333';
const CONFIG_KEYS: ConfigKey[] = [
  'AI_KILL_SWITCH',
  'AI_IMAGE_ENABLED',
  'AI_OPENAI_API_KEY',
  'AI_COMFYUI_ENDPOINT',
];

describe('AI image generation: streaming', () => {
  const db = getDatabase();
  let client: TestClient;
  const spies: { mockRestore(): void }[] = [];

  beforeAll(async () => {
    const { baseUrl } = await startTestServer();
    await enablePasswordLoginForTests();
    await configService.set(db, 'AI_KILL_SWITCH', 'false');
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
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  afterAll(async () => {
    for (const key of CONFIG_KEYS) await configService.delete(db, key);
    imageGenerationService.invalidateConfiguration();
    await db.delete(users).where(eq(users.username, USERNAME));
    await stopTestServer();
  });

  it('keeps the connection alive while a slow server draws', async () => {
    const audit = spyOn(imageAuditService, 'create').mockResolvedValue(undefined as never);
    const realSetInterval = globalThis.setInterval;
    spies.push(
      audit,
      spyOn(imageGenerationService, 'isAvailable').mockResolvedValue(true),
      spyOn(imageProfileService, 'getById').mockResolvedValue({
        id: PROFILE_ID,
        name: 'Slow server',
        enabled: true,
        provider: 'comfyui',
        modelId: 'sdxl.safetensors',
        modelConfig: null,
        defaultSize: null,
        supportedSizes: null,
        usesAspectRatioOnly: false,
        creditCost: 0,
      } as never),
      spyOn(imageGenerationService, 'generateStream').mockImplementation(async function* () {
        await Bun.sleep(60);
        yield {
          type: 'completed',
          result: { created: 0, data: [], provider: 'comfyui', model: 'm', request: {} },
        } as never;
      }),
      // Seconds become milliseconds, so the test needn't wait for them
      spyOn(globalThis, 'setInterval').mockImplementation(((run: () => void, ms: number) =>
        realSetInterval(run, ms / 1000)) as never)
    );

    const { response } = await client.request('/api/v1/ai/image/generate-stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'a lighthouse', profileId: PROFILE_ID }),
    });

    expect(response.status).toBe(200);
    const blocks = (await response.text()).trim().split('\n\n');
    expect(blocks[0]).toBe(': keep-alive');
    expect(blocks.at(-1)).toStartWith('event: completed');
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it('stops using a key or an address once it is removed', async () => {
    const available = async () => {
      imageGenerationService.invalidateConfiguration();
      const { providers } = await imageGenerationService.getStatus(db);
      return providers.filter((provider) => provider.available).map((provider) => provider.type);
    };
    await configService.set(db, 'AI_IMAGE_ENABLED', 'true');
    await configService.set(db, 'AI_OPENAI_API_KEY', TEST_API_KEYS.OPENAI);
    await configService.set(db, 'AI_COMFYUI_ENDPOINT', 'http://comfy.test:8188');
    expect(await available()).toEqual(expect.arrayContaining(['openai', 'comfyui']));

    await configService.delete(db, 'AI_OPENAI_API_KEY');
    await configService.delete(db, 'AI_COMFYUI_ENDPOINT');
    const left = await available();
    expect(left).not.toContain('openai');
    expect(left).not.toContain('comfyui');
  });
});
