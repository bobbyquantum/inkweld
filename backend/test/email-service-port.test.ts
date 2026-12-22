import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, spyOn } from 'bun:test';
import { drizzle, type BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import { Database as BunDatabase } from 'bun:sqlite';
import { join } from 'node:path';
import nodemailer from 'nodemailer';
import * as schema from '../src/db/schema';
import { configService } from '../src/services/config.service';
import { emailService } from '../src/services/email.service';

let db: BunSQLiteDatabase<typeof schema>;
let sqlite: BunDatabase;

/**
 * Integration tests for email.service.ts port validation.
 *
 * These exercise the actual getTransporter() code path by calling
 * sendEmail() with various EMAIL_PORT config values and a fake transport.
 */

beforeAll(async () => {
  sqlite = new BunDatabase(':memory:');
  db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: join(__dirname, '../drizzle') });
});

afterAll(() => {
  sqlite.close();
});

beforeEach(async () => {
  // Enable email and set minimal config for transporter creation
  await configService.set(db, 'EMAIL_ENABLED', 'true');
  await configService.set(db, 'EMAIL_HOST', 'localhost');
  await configService.set(db, 'EMAIL_FROM', 'test@example.com');
});

afterEach(() => {
  // Clear transporter cache so each test creates fresh
  emailService.invalidateTransporter();
});

describe('EmailService port validation (integration)', () => {
  it.each([
    ['2525', 2525],
    ['1', 1],
    ['65535', 65535],
    ['not-a-number', 587],
    ['0', 587],
    ['-25', 587],
    ['65536', 587],
  ])('connects with port setting %s on port %d', async (setting, port) => {
    await configService.set(db, 'EMAIL_PORT', setting);
    const createTransport = spyOn(nodemailer, 'createTransport').mockReturnValue({
      sendMail: async () => ({}),
    } as never);
    try {
      const result = await emailService.sendEmail(db, {
        to: 'user@example.com',
        subject: 'Test',
        html: '<p>Test</p>',
        text: 'Test',
      });

      expect(result.success).toBe(true);
      expect(createTransport.mock.lastCall?.[0]).toMatchObject({ host: 'localhost', port });
    } finally {
      createTransport.mockRestore();
    }
  });
});
