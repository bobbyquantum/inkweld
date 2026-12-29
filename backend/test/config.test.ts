import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, spyOn } from 'bun:test';
import { drizzle, type BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import { Database as BunDatabase } from 'bun:sqlite';
import { join } from 'node:path';
import * as schema from '../src/db/schema';
import {
  config as envConfig,
  DEV_FALLBACK_SECRET,
  PUBLISHED_KEYS,
  SAMPLE_SECRETS,
} from '../src/config/env';
import { configService, type ConfigValue } from '../src/services/config.service';
import { config, CONFIG_KEYS, type ConfigKey } from '../src/db/schema/config';
import { DEFAULT_SYNC_QUOTA_BYTES, parseSyncQuotaBytes } from '../src/utils/sync-quota';
import { eq } from 'drizzle-orm';

let db: BunSQLiteDatabase<typeof schema>;
let sqlite: BunDatabase;

beforeAll(async () => {
  // Clear config-related environment variables to ensure tests use defaults
  // NOTE: This is critical for test stability - the codespace may have env vars like
  // GITHUB_ENABLED or LOCAL_USERS_ENABLED set, which would cause tests to fail when
  // checking for default values. Changes to process.env only affect this test process.
  for (const key of Object.keys(CONFIG_KEYS)) {
    const envVar = CONFIG_KEYS[key as ConfigKey].envVar;
    delete process.env[envVar];
  }

  // Create in-memory database for tests
  sqlite = new BunDatabase(':memory:');
  db = drizzle(sqlite, { schema });

  // Run migrations
  const migrationsFolder = join(__dirname, '../drizzle');
  migrate(db, { migrationsFolder });
});

afterAll(() => {
  sqlite.close();
});

beforeEach(async () => {
  // Clear config table before each test
  await db.delete(config);
});

describe('ConfigService', () => {
  describe('get', () => {
    it('should return default value when not set in database or environment', async () => {
      const result = await configService.get(db, 'AI_KILL_SWITCH');

      expect(result.key).toBe('AI_KILL_SWITCH');
      expect(result.value).toBe('true'); // Default is true for safety
      expect(result.source).toBe('default');
      expect(result.encrypted).toBe(false);
    });

    it('should return database value when set', async () => {
      // Set value in database
      await configService.set(db, 'AI_KILL_SWITCH', 'false');

      const result = await configService.get(db, 'AI_KILL_SWITCH');

      expect(result.key).toBe('AI_KILL_SWITCH');
      expect(result.value).toBe('false');
      expect(result.source).toBe('database');
    });
  });

  describe('getBoolean', () => {
    it.each<[boolean, string]>([
      [true, 'true'],
      [true, '1'],
      [false, 'false'],
      [false, 'maybe'],
    ])('should return %s for "%s" string', async (expected, value) => {
      await configService.set(db, 'LOCAL_USERS_ENABLED', value);
      const result = await configService.getBoolean(db, 'LOCAL_USERS_ENABLED');
      expect(result).toBe(expected);
    });
  });

  describe('getBooleanWithSource', () => {
    it('should indicate when value is explicitly set in database', async () => {
      await configService.set(db, 'GITHUB_ENABLED', 'true');
      const result = await configService.getBooleanWithSource(db, 'GITHUB_ENABLED');

      expect(result.value).toBe(true);
      expect(result.isExplicitlySet).toBe(true);
    });

    it('should indicate when value uses default', async () => {
      // Don't set any value - use default
      // Use AI_KILL_SWITCH which defaults to true and was not set by previous test
      const result = await configService.getBooleanWithSource(db, 'AI_KILL_SWITCH');

      expect(result.value).toBe(true); // Default for AI_KILL_SWITCH is true (safety)
      expect(result.isExplicitlySet).toBe(false);
    });
  });

  describe('getAll', () => {
    it('should return all config keys with their values', async () => {
      const result = await configService.getAll(db);

      // Should have all CONFIG_KEYS
      expect(result).toHaveProperty('AI_KILL_SWITCH');
      expect(result).toHaveProperty('LOCAL_USERS_ENABLED');
      expect(result).toHaveProperty('GITHUB_ENABLED');
      expect(result).toHaveProperty('AI_IMAGE_ENABLED');

      // Each value should have correct structure
      const killSwitch = result['AI_KILL_SWITCH'] as ConfigValue;
      expect(killSwitch.key).toBe('AI_KILL_SWITCH');
      expect(killSwitch.category).toBe('ai');
      expect(typeof killSwitch.value).toBe('string');
    });
  });

  describe('getMany', () => {
    it('resolves each key with database > environment > default precedence in one call', async () => {
      await configService.set(db, 'EMAIL_ENABLED', 'true');
      const result = await configService.getMany(db, [
        'EMAIL_ENABLED',
        'PASSKEYS_ENABLED',
        'PRIVACY_POLICY_URL',
      ] as const);

      expect(result.EMAIL_ENABLED.source).toBe('database');
      expect(result.EMAIL_ENABLED.value).toBe('true');
      expect(result.PASSKEYS_ENABLED.source).not.toBe('database');
      expect(result.PRIVACY_POLICY_URL.key).toBe('PRIVACY_POLICY_URL');
      // Matches the single-key path exactly.
      expect(result.PASSKEYS_ENABLED).toEqual(await configService.get(db, 'PASSKEYS_ENABLED'));
      await configService.delete(db, 'EMAIL_ENABLED');
    });

    it('returns an empty record for no keys', async () => {
      expect(await configService.getMany(db, [])).toEqual({});
    });
  });

  describe('getByCategory', () => {
    it('should return only auth category configs', async () => {
      const result = await configService.getByCategory(db, 'auth');

      // Should have auth keys
      expect(result).toHaveProperty('USER_APPROVAL_REQUIRED');
      expect(result).toHaveProperty('LOCAL_USERS_ENABLED');

      // Should NOT have AI keys
      expect(result).not.toHaveProperty('AI_KILL_SWITCH');
      expect(result).not.toHaveProperty('AI_IMAGE_ENABLED');
    });

    it('should return only ai category configs', async () => {
      const result = await configService.getByCategory(db, 'ai');

      // Should have AI keys
      expect(result).toHaveProperty('AI_KILL_SWITCH');
      expect(result).toHaveProperty('AI_IMAGE_ENABLED');
      expect(result).toHaveProperty('AI_LINT_ENABLED');

      // Should NOT have auth keys
      expect(result).not.toHaveProperty('USER_APPROVAL_REQUIRED');
      expect(result).not.toHaveProperty('LOCAL_USERS_ENABLED');
    });

    it('should return only github category configs', async () => {
      const result = await configService.getByCategory(db, 'github');

      // Should have GitHub keys
      expect(result).toHaveProperty('GITHUB_ENABLED');
      expect(result).toHaveProperty('GITHUB_CLIENT_ID');
      expect(result).toHaveProperty('GITHUB_CLIENT_SECRET');

      // Should NOT have other keys
      expect(result).not.toHaveProperty('AI_KILL_SWITCH');
      expect(result).not.toHaveProperty('USER_APPROVAL_REQUIRED');
    });
  });

  describe('set', () => {
    it('should insert new config value', async () => {
      await configService.set(db, 'AI_IMAGE_DEFAULT_PROVIDER', 'openai');

      const result = await configService.get(db, 'AI_IMAGE_DEFAULT_PROVIDER');
      expect(result.value).toBe('openai');
      expect(result.source).toBe('database');
    });

    it('should update existing config value', async () => {
      await configService.set(db, 'AI_IMAGE_DEFAULT_PROVIDER', 'openai');
      await configService.set(db, 'AI_IMAGE_DEFAULT_PROVIDER', 'stable-diffusion');

      const result = await configService.get(db, 'AI_IMAGE_DEFAULT_PROVIDER');
      expect(result.value).toBe('stable-diffusion');
    });

    it('should encrypt sensitive values', async () => {
      await configService.set(db, 'AI_OPENAI_API_KEY', 'sk-test-key-12345');

      // Check that the value is stored encrypted in DB
      const dbValue = await db
        .select()
        .from(config)
        .where(eq(config.key, 'AI_OPENAI_API_KEY'))
        .get();
      expect(dbValue?.encrypted).toBe(true);
      expect(dbValue?.value).not.toBe('sk-test-key-12345'); // Should be encrypted

      // But get() should return decrypted value
      const result = await configService.get(db, 'AI_OPENAI_API_KEY');
      expect(result.value).toBe('sk-test-key-12345');
      expect(result.encrypted).toBe(true);
    });
  });

  describe('delete', () => {
    it('should delete config from database', async () => {
      await configService.set(db, 'LOCAL_USERS_ENABLED', 'false');
      await configService.delete(db, 'LOCAL_USERS_ENABLED');

      const result = await configService.get(db, 'LOCAL_USERS_ENABLED');
      expect(result.source).toBe('default'); // Falls back to default
    });
  });

  describe('isFeatureEnabled', () => {
    it('should check userApproval feature', async () => {
      await configService.set(db, 'USER_APPROVAL_REQUIRED', 'true');
      const result = await configService.isFeatureEnabled(db, 'userApproval');
      expect(result).toBe(true);

      await configService.set(db, 'USER_APPROVAL_REQUIRED', 'false');
      const result2 = await configService.isFeatureEnabled(db, 'userApproval');
      expect(result2).toBe(false);
    });

    it.each<[feature: 'localUsers' | 'github' | 'aiLint' | 'aiImage', configKey: ConfigKey]>([
      ['localUsers', 'LOCAL_USERS_ENABLED'],
      ['github', 'GITHUB_ENABLED'],
      ['aiLint', 'AI_LINT_ENABLED'],
      ['aiImage', 'AI_IMAGE_ENABLED'],
    ])('should check %s feature', async (feature, configKey) => {
      await configService.set(db, configKey, 'true');
      const result = await configService.isFeatureEnabled(db, feature);
      expect(result).toBe(true);
    });
  });

  describe('encryption edge cases', () => {
    it('should handle decryption failure gracefully', async () => {
      // Insert an invalid encrypted value directly
      await db.insert(config).values({
        key: 'AI_OPENAI_API_KEY',
        value: 'invalid:encrypted:format',
        encrypted: true,
        category: 'ai',
      });

      // No environment variable and no default: the key counts as not set.
      const result = await configService.get(db, 'AI_OPENAI_API_KEY');
      expect(result.value).toBe('');
      expect(result.source).toBe('default');
    });

    it('should use the environment variable when decryption fails', async () => {
      await db.insert(config).values({
        key: 'AI_OPENAI_API_KEY',
        value: 'invalid:encrypted:format',
        encrypted: true,
        category: 'ai',
      });
      process.env['OPENAI_API_KEY'] = 'sk-from-env';
      try {
        const { AI_OPENAI_API_KEY: result } = await configService.getMany(db, [
          'AI_OPENAI_API_KEY',
        ]);
        expect(result.value).toBe('sk-from-env');
        expect(result.source).toBe('environment');
      } finally {
        delete process.env['OPENAI_API_KEY'];
      }
    });
  });

  /**
   * Deriving the key for one stored value takes some 40 ms of the server's only
   * thread, and every start of the app reads the AI keys.
   */
  describe('reading encrypted settings again and again', () => {
    const OWN_KEY = 'a-deployment-key-of-its-own-with-32-plus-chars';
    const internals = configService as unknown as { decryptWith(): string };

    afterEach(() => {
      configService.setDatabaseKey(envConfig.databaseKey);
    });

    it('decrypts a stored value once', async () => {
      await configService.set(db, 'AI_OPENAI_API_KEY', 'sk-first');
      const attempts = spyOn(internals, 'decryptWith');
      try {
        await configService.get(db, 'AI_OPENAI_API_KEY');
        await configService.getMany(db, ['AI_OPENAI_API_KEY']);
        expect(attempts).toHaveBeenCalledTimes(1);

        await configService.set(db, 'AI_OPENAI_API_KEY', 'sk-second');
        expect((await configService.get(db, 'AI_OPENAI_API_KEY')).value).toBe('sk-second');
        expect(attempts).toHaveBeenCalledTimes(2);
      } finally {
        attempts.mockRestore();
      }
    });

    it('does not try again to decrypt what no key decrypts', async () => {
      await configService.set(db, 'AI_OPENAI_API_KEY', 'sk-first');
      configService.setDatabaseKey(OWN_KEY);
      await db.update(config).set({ value: 'AAAA:AAAA:AAAA:AAAA' });
      const attempts = spyOn(internals, 'decryptWith');
      try {
        await configService.get(db, 'AI_OPENAI_API_KEY');
        const first = attempts.mock.calls.length;
        expect((await configService.get(db, 'AI_OPENAI_API_KEY')).source).toBe('default');
        expect(attempts).toHaveBeenCalledTimes(first);
      } finally {
        attempts.mockRestore();
      }
    });
  });

  /**
   * A deployment that ran without a key of its own (or with a sample value
   * from the docs) encrypted its settings with a key published in this
   * repository. Once it runs with its own key, those settings must still be
   * readable, and are stored again under the new key.
   */
  describe('settings encrypted with a published key', () => {
    const OWN_KEY = 'a-deployment-key-of-its-own-with-32-plus-chars';

    afterEach(() => {
      // Back to the key every other test uses (the development key under test).
      configService.setDatabaseKey(envConfig.databaseKey);
    });

    async function storedValue(key: ConfigKey): Promise<string | undefined> {
      const row = await db.select().from(config).where(eq(config.key, key)).get();
      return row?.value;
    }

    /** Store `value` encrypted with `databaseKey`, then switch to the deployment's own key. */
    async function storeWith(databaseKey: string, key: ConfigKey, value: string): Promise<string> {
      configService.setDatabaseKey(databaseKey);
      await configService.set(db, key, value);
      configService.setDatabaseKey(OWN_KEY);
      return (await storedValue(key)) ?? '';
    }

    it.each(PUBLISHED_KEYS.map((key) => [key]))(
      'reads a value encrypted with a published key and stores it again (%#)',
      async (publishedKey) => {
        const before = await storeWith(publishedKey, 'OIDC_CLIENT_SECRET', 'client-secret-1');

        const result = await configService.get(db, 'OIDC_CLIENT_SECRET');
        expect(result.value).toBe('client-secret-1');
        expect(result.source).toBe('database');

        const after = await storedValue('OIDC_CLIENT_SECRET');
        expect(after).not.toBe(before);
        // Read again: the stored value now decrypts with the deployment's key,
        // so it is not rewritten a second time.
        expect((await configService.get(db, 'OIDC_CLIENT_SECRET')).value).toBe('client-secret-1');
        expect(await storedValue('OIDC_CLIENT_SECRET')).toBe(after);
      }
    );

    it('stores values read through getMany again too', async () => {
      const before = await storeWith(DEV_FALLBACK_SECRET, 'EMAIL_PASSWORD', 'smtp-password');

      const values = await configService.getMany(db, ['EMAIL_PASSWORD', 'EMAIL_ENABLED']);
      expect(values.EMAIL_PASSWORD.value).toBe('smtp-password');
      expect(await storedValue('EMAIL_PASSWORD')).not.toBe(before);
    });

    it('leaves a value encrypted with an unknown key as it was', async () => {
      const before = await storeWith(
        'some-other-key-that-is-not-published-anywhere',
        'OIDC_CLIENT_SECRET',
        'client-secret-2'
      );

      const result = await configService.get(db, 'OIDC_CLIENT_SECRET');
      // Not the ciphertext: it would be sent to the provider as the secret.
      expect(result.value).toBe('');
      expect(await storedValue('OIDC_CLIENT_SECRET')).toBe(before);
      // A second read gives the same answer.
      expect((await configService.get(db, 'OIDC_CLIENT_SECRET')).value).toBe(result.value);
    });

    it('does not move values between published keys in development', async () => {
      const before = await storeWith(SAMPLE_SECRETS[0], 'OIDC_CLIENT_SECRET', 'client-secret-3');
      configService.setDatabaseKey(DEV_FALLBACK_SECRET);

      await configService.get(db, 'OIDC_CLIENT_SECRET');
      expect(await storedValue('OIDC_CLIENT_SECRET')).toBe(before);
    });

    it('keeps a value saved after the old one was read', async () => {
      await storeWith(DEV_FALLBACK_SECRET, 'OIDC_CLIENT_SECRET', 'old-secret');
      const staleCiphertext = (await storedValue('OIDC_CLIENT_SECRET')) ?? '';
      // An admin saves a new value between the read and the write-back.
      await configService.set(db, 'OIDC_CLIENT_SECRET', 'new-secret');
      const saved = await storedValue('OIDC_CLIENT_SECRET');

      const internals = configService as unknown as {
        reencryptStored(
          db: unknown,
          reads: { key: ConfigKey; ciphertext: string; value: string }[]
        ): Promise<void>;
      };
      await internals.reencryptStored(db, [
        { key: 'OIDC_CLIENT_SECRET', ciphertext: staleCiphertext, value: 'old-secret' },
      ]);

      expect(await storedValue('OIDC_CLIENT_SECRET')).toBe(saved);
      expect((await configService.get(db, 'OIDC_CLIENT_SECRET')).value).toBe('new-secret');
    });
  });

  describe('SYNC_QUOTA_DEFAULT_BYTES', () => {
    it('should default to 100 MB when unset', async () => {
      const result = await configService.get(db, 'SYNC_QUOTA_DEFAULT_BYTES');

      expect(result.source).toBe('default');
      expect(result.value).toBe(String(DEFAULT_SYNC_QUOTA_BYTES));
    });

    it('should use the database value when an admin sets one', async () => {
      await configService.set(db, 'SYNC_QUOTA_DEFAULT_BYTES', '5242880');

      const result = await configService.get(db, 'SYNC_QUOTA_DEFAULT_BYTES');
      expect(result.source).toBe('database');
      expect(parseSyncQuotaBytes(result.value)).toBe(5242880);
    });

    it('should be listed in the general config category', async () => {
      const general = await configService.getByCategory(db, 'general');
      expect(general).toHaveProperty('SYNC_QUOTA_DEFAULT_BYTES');
    });
  });
});
