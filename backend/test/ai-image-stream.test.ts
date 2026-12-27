/**
 * POST /api/v1/ai/image/generate-stream, and what the generation service makes
 * of keys and addresses that are added and removed while the server runs.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { getDatabase } from '../src/db/index';
import type { ConfigKey } from '../src/db/schema/config';
import { users } from '../src/db/schema/index';
import { configService } from '../src/services/config.service';
import { imageAuditService } from '../src/services/image-audit.service';
import { imageGenerationService } from '../src/services/image-generation.service';
import { imageProfileService } from '../src/services/image-profile.service';
import type { OpenAIImageProvider } from '../src/services/image-providers/openai-provider';
import type { ImageGenerateResponse, ImageStreamEvent } from '../src/types/image-generation';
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

  // A picture costs money, whether or not anybody is still there to see it
  describe('of a picture from OpenAI', () => {
    const openai = imageGenerationService.getProvider('openai') as OpenAIImageProvider;
    let audit: ReturnType<typeof spyOn<typeof imageAuditService, 'create'>>;
    /** What the provider does, one event after the other. */
    let provider: () => AsyncGenerator<ImageStreamEvent>;

    const picture: ImageGenerateResponse = {
      created: 0,
      data: [{ b64Json: 'AAAA', index: 0 }],
      provider: 'openai',
      model: 'gpt-image-2.6-flare',
      request: { prompt: 'a lighthouse' },
    };
    const preview: ImageStreamEvent = {
      type: 'partial_image',
      b64Json: 'BBBB',
      partialImageIndex: 0,
    };

    beforeEach(() => {
      audit = spyOn(imageAuditService, 'create').mockResolvedValue(undefined as never);
      spies.push(
        audit,
        spyOn(imageGenerationService, 'isAvailable').mockResolvedValue(true),
        spyOn(openai, 'isAvailable').mockReturnValue(true),
        spyOn(openai, 'generateStream').mockImplementation(() => provider()),
        spyOn(openai, 'generate').mockImplementation((request) =>
          Promise.resolve({
            ...picture,
            data: Array.from({ length: request.n ?? 1 }, (_, index) => ({
              b64Json: 'CCCC',
              index,
            })),
          })
        ),
        spyOn(imageProfileService, 'getById').mockResolvedValue({
          id: PROFILE_ID,
          name: 'House style',
          enabled: true,
          provider: 'openai',
          modelId: 'gpt-image-2.6-flare',
          modelConfig: null,
          defaultSize: null,
          supportedSizes: null,
          usesAspectRatioOnly: false,
          creditCost: 3,
        } as never)
      );
    });

    const order = async (options: { n?: number; signal?: AbortSignal } = {}) => {
      const { response } = await client.request('/api/v1/ai/image/generate-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'a lighthouse', profileId: PROFILE_ID, n: options.n }),
        signal: options.signal,
      });
      expect(response.status).toBe(200);
      return response;
    };

    const readerOf = (response: Response) => {
      if (!response.body) throw new Error('The answer has no body');
      return response.body.getReader();
    };

    it('is recorded before it is sent', async () => {
      let recorded = false;
      audit.mockImplementationOnce((async () => {
        await Bun.sleep(40);
        recorded = true;
      }) as never);
      provider = async function* () {
        yield { type: 'completed', result: picture };
      };
      const decoder = new TextDecoder();
      const reader = readerOf(await order());
      const readUntil = async (words: string, before = ''): Promise<void> => {
        const text = before + decoder.decode((await reader.read()).value);
        if (!text.includes(words)) await readUntil(words, text);
      };

      await readUntil('event: completed');

      expect(recorded).toBe(true);
      expect(audit.mock.calls[0][1]).toMatchObject({
        profileName: 'House style',
        prompt: 'a lighthouse',
        creditCost: 3,
        status: 'success',
      });
    });

    it('is recorded when nobody waited for it', async () => {
      let finish = () => {};
      const left = new Promise<void>((resolve) => (finish = resolve));
      provider = async function* () {
        yield preview;
        await left;
        // By now the server knows that the connection is gone
        await Bun.sleep(50);
        yield preview;
        yield { type: 'completed', result: picture };
      };
      const app = new AbortController();
      await readerOf(await order({ signal: app.signal })).read();

      app.abort();
      finish();

      await Bun.sleep(150);
      expect(audit).toHaveBeenCalledTimes(1);
    });

    it('brings all the pictures that were asked for', async () => {
      const text = await (await order({ n: 4 })).text();

      const [, data] = text.split('event: completed\ndata: ');
      const { result } = JSON.parse(data) as { result: ImageGenerateResponse };
      expect(result.data).toHaveLength(4);
      expect(audit.mock.calls[0][1]).toMatchObject({ creditCost: 12 });
    });

    it('says what went wrong when the provider breaks off', async () => {
      provider = () => {
        throw new Error('The provider is on holiday');
      };

      const text = await (await order()).text();

      expect(text).toContain('event: error');
      expect(text).toContain('The provider is on holiday');
      expect(audit).not.toHaveBeenCalled();
    });
  });
});
