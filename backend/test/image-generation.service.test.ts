/**
 * The providers of AI images are set up from the settings. What an
 * administrator takes away there must not stay in use, on whichever copy of the
 * server the request lands.
 */
import { Database as BunDatabase } from 'bun:sqlite';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  setSystemTime,
  spyOn,
} from 'bun:test';
import { drizzle, type BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import { join } from 'node:path';
import * as schema from '../src/db/schema';
import { config, type ConfigKey } from '../src/db/schema/config';
import { configService } from '../src/services/config.service';
import { imageGenerationService } from '../src/services/image-generation.service';
import type { ImageProviderType } from '../src/types/image-generation';
import { TEST_API_KEYS } from './test-credentials';

describe('image providers and their settings', () => {
  let sqlite: BunDatabase;
  let db: BunSQLiteDatabase<typeof schema>;
  let fetched: ReturnType<typeof spyOn<typeof globalThis, 'fetch'>>;

  const save = async (settings: Partial<Record<ConfigKey, string>>) => {
    await Promise.all(
      Object.entries(settings).map(([key, value]) => configService.set(db, key as ConfigKey, value))
    );
    imageGenerationService.invalidateConfiguration();
  };
  const remove = async (key: ConfigKey) => {
    await configService.delete(db, key);
    imageGenerationService.invalidateConfiguration();
  };
  const available = async () => {
    const { providers } = await imageGenerationService.getStatus(db);
    return providers.filter((p) => p.available).map((p) => p.type);
  };
  const generate = (provider: ImageProviderType = 'openai') =>
    imageGenerationService.generate(db, {
      ...{ prompt: 'A ferry at night', profileId: 'p', provider, model: 'some-model', n: 1 },
    });

  beforeAll(() => {
    sqlite = new BunDatabase(':memory:');
    db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder: join(__dirname, '../drizzle') });
  });

  beforeEach(async () => {
    await db.delete(config);
    await save({ AI_IMAGE_ENABLED: 'true' });
    fetched = spyOn(globalThis, 'fetch').mockImplementation((() =>
      Promise.resolve(Response.json({ created: 0, data: [{ b64_json: 'AAAA' }] }))) as never);
  });

  afterEach(() => {
    fetched.mockRestore();
    setSystemTime();
  });

  afterAll(() => {
    imageGenerationService.invalidateConfiguration();
    sqlite.close();
  });

  it('has a provider once it has a key, and none while images are switched off', async () => {
    expect(await available()).toEqual([]);

    await save({ AI_FALAI_API_KEY: TEST_API_KEYS.FALAI });
    expect(await available()).toEqual(['falai']);

    await save({ AI_IMAGE_ENABLED: 'false' });
    expect(await available()).toEqual([]);
  });

  it('takes the preferred provider when it can be used, else the first that can', async () => {
    await save({
      ...{ AI_OPENAI_API_KEY: TEST_API_KEYS.OPENAI, AI_FALAI_API_KEY: TEST_API_KEYS.FALAI },
      AI_IMAGE_DEFAULT_PROVIDER: 'falai',
    });
    expect((await imageGenerationService.getStatus(db)).defaultProvider).toBe('falai');

    await remove('AI_FALAI_API_KEY');
    expect((await imageGenerationService.getStatus(db)).defaultProvider).toBe('openai');
  });

  it('stops using a key that is gone, also for a provider that was switched on', async () => {
    await save({ AI_OPENAI_API_KEY: TEST_API_KEYS.OPENAI, AI_IMAGE_OPENAI_ENABLED: 'true' });
    await generate();
    expect(fetched).toHaveBeenCalledTimes(1);

    await remove('AI_OPENAI_API_KEY');

    expect(await available()).toEqual([]);
    await expect(generate()).rejects.toThrow("'openai' is not available");
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('goes back to the address of OpenAI when another one is gone', async () => {
    await save({
      AI_OPENAI_API_KEY: TEST_API_KEYS.OPENAI,
      AI_OPENAI_ENDPOINT: 'https://ai.example.com/v1',
    });
    await generate();
    await remove('AI_OPENAI_ENDPOINT');
    await generate();

    expect(fetched.mock.calls.map(([url]) => new URL(url as string).host)).toEqual([
      'ai.example.com',
      'api.openai.com',
    ]);
  });

  it('goes back to the built-in models when a list of them is gone', async () => {
    const models = async () => {
      const { providers } = await imageGenerationService.getStatus(db);
      return providers.find((p) => p.type === 'openai')?.models.map((m) => m.id);
    };
    const builtIn = await models();

    await save({ AI_IMAGE_OPENAI_MODELS: '[{"id":"house-model","name":"House model"}]' });
    expect(await models()).toEqual(['house-model']);

    await save({ AI_IMAGE_OPENAI_MODELS: 'not a list' });
    expect(await models()).toEqual(builtIn);
  });

  it('hears within seconds of a change that another copy of the server made', async () => {
    await save({ AI_OPENAI_API_KEY: TEST_API_KEYS.OPENAI });
    expect(await available()).toEqual(['openai']);

    await configService.delete(db, 'AI_OPENAI_API_KEY');
    setSystemTime(new Date(Date.now() + 5_000));

    expect(await available()).toEqual([]);
  });

  it('reads the settings in one go', async () => {
    await save({ AI_OPENAI_API_KEY: TEST_API_KEYS.OPENAI });
    const reads = spyOn(db, 'select');
    try {
      await available();
      await generate();
      expect(reads).toHaveBeenCalledTimes(1);
    } finally {
      reads.mockRestore();
    }
  });
});
