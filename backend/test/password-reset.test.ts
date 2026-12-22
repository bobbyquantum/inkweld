import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'bun:test';
import { drizzle, type BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import { Database as BunDatabase } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import * as schema from '../src/db/schema';
import { users, passwordResetTokens } from '../src/db/schema';
import { configService } from '../src/services/config.service';
import { passwordResetService } from '../src/services/password-reset.service';
import { config } from '../src/db/schema/config';
import { TEST_PASSWORDS } from './test-credentials';

let db: BunSQLiteDatabase<typeof schema>;
let sqlite: BunDatabase;
let testUserId: string;
const testEmail = 'resettest@example.com';

beforeAll(async () => {
  // Create in-memory database for tests
  sqlite = new BunDatabase(':memory:');
  // Enable foreign key enforcement for cascade delete tests
  sqlite.run('PRAGMA foreign_keys = ON');
  db = drizzle(sqlite, { schema });

  // Run migrations
  const migrationsFolder = join(__dirname, '../drizzle');
  migrate(db, { migrationsFolder });
});

afterAll(() => {
  sqlite.close();
});

beforeEach(async () => {
  // Clear test data before each test
  await db.delete(passwordResetTokens);
  await db.delete(users);
  await db.delete(config);

  // Create a test user
  testUserId = crypto.randomUUID();
  const hashedPassword = await bcrypt.hash(TEST_PASSWORDS.OLD, 10);
  await db.insert(users).values({
    id: testUserId,
    username: 'resetuser',
    email: testEmail,
    password: hashedPassword,
    approved: true,
    enabled: true,
  });
});

describe('Password Reset Tokens Schema', () => {
  it('should cascade delete tokens when user is deleted', async () => {
    const tokenHash = 'b'.repeat(64);
    const now = Math.floor(Date.now() / 1000);

    await db.insert(passwordResetTokens).values({
      userId: testUserId,
      tokenHash,
      expiresAt: now + 3600,
      createdAt: now,
    });

    // Delete the user
    await db.delete(users).where(eq(users.id, testUserId));

    // Token should be gone
    const result = await db.select().from(passwordResetTokens);
    expect(result).toHaveLength(0);
  });
});

describe('Password Reset Config', () => {
  it('should default EMAIL_ENABLED to false', async () => {
    const result = await configService.getBoolean(db, 'EMAIL_ENABLED');
    expect(result).toBe(false);
  });

  it('should return true when EMAIL_ENABLED is set', async () => {
    await configService.set(db, 'EMAIL_ENABLED', 'true');
    const result = await configService.getBoolean(db, 'EMAIL_ENABLED');
    expect(result).toBe(true);
  });
});

describe('Password Reset Integration', () => {
  const rawToken = 'f'.repeat(64);
  const refused = { success: false, error: 'Invalid or expired reset link' };

  async function plantToken(values: { expiresIn: number; usedAt?: number }): Promise<void> {
    const now = Math.floor(Date.now() / 1000);
    await db.insert(passwordResetTokens).values({
      userId: testUserId,
      tokenHash: createHash('sha256').update(rawToken).digest('hex'),
      expiresAt: now + values.expiresIn,
      createdAt: now - 3600,
      usedAt: values.usedAt,
    });
  }

  async function passwordIs(password: string): Promise<boolean> {
    const [user] = await db.select().from(users).where(eq(users.id, testUserId));
    return bcrypt.compare(password, user.password ?? '');
  }

  it('should refuse an expired token', async () => {
    await plantToken({ expiresIn: -10 });

    expect(await passwordResetService.resetPassword(db, rawToken, TEST_PASSWORDS.NEW)).toEqual(
      refused
    );
    expect(await passwordIs(TEST_PASSWORDS.OLD)).toBe(true);
  });

  it('should not allow reuse of a used token', async () => {
    await plantToken({ expiresIn: 3600 });

    expect(await passwordResetService.resetPassword(db, rawToken, TEST_PASSWORDS.NEW)).toEqual({
      success: true,
    });
    expect(await passwordIs(TEST_PASSWORDS.NEW)).toBe(true);

    expect(await passwordResetService.resetPassword(db, rawToken, TEST_PASSWORDS.ALT)).toEqual(
      refused
    );
    expect(await passwordIs(TEST_PASSWORDS.NEW)).toBe(true);
  });

  it('should cleanup expired tokens', async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = (name: string, expiresAt: number, usedAt?: number) => ({
      userId: testUserId,
      tokenHash: name.padEnd(64, '0'),
      expiresAt,
      createdAt: now - 4000,
      usedAt,
    });
    await db
      .insert(passwordResetTokens)
      .values([
        token('expired', now - 100),
        token('valid', now + 3600),
        token('used-today', now + 3600, now - 60),
        token('used-long-ago', now + 3600, now - 90_000),
      ]);

    await passwordResetService.cleanup(db);

    const remaining = await db.select().from(passwordResetTokens);
    expect(remaining.map((row) => row.tokenHash.replace(/0+$/, '')).sort()).toEqual([
      'used-today',
      'valid',
    ]);
  });
});
