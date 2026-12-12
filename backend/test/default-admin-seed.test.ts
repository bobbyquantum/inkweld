import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { config } from '../src/config/env';
import { seedDefaultAdmin } from '../src/db/bun-sqlite';
import { getDatabase } from '../src/db/index';
import { users } from '../src/db/schema/index';
import { userService } from '../src/services/user.service';
import type { BunDatabaseInstance } from '../src/db/bun-sqlite';
import { startTestServer, stopTestServer } from './server-test-helper';

const USERNAME = 'seeded-admin-test';
const PASSWORD = 'seeded-admin-password-1';

describe('seedDefaultAdmin', () => {
  const original = { ...config.defaultAdmin };
  let db: BunDatabaseInstance;

  beforeAll(async () => {
    await startTestServer();
    db = getDatabase() as unknown as BunDatabaseInstance;
    config.defaultAdmin = { username: USERNAME, password: PASSWORD, enabled: true };
  });

  afterEach(async () => {
    await db.delete(users).where(eq(users.username, USERNAME));
  });

  afterAll(async () => {
    config.defaultAdmin = original;
    await stopTestServer();
  });

  async function createUser(password: string) {
    const user = await userService.create(db, {
      username: USERNAME,
      password,
      email: `${USERNAME}@example.com`,
      name: USERNAME,
    });
    await userService.setUserAdmin(db, user.id, false);
    return user;
  }

  async function reload(id: string) {
    const [row] = await db.select().from(users).where(eq(users.id, id));
    return row;
  }

  it('creates the admin when the name is free', async () => {
    await seedDefaultAdmin(db);
    const created = await userService.findByUsername(db, USERNAME);
    expect(created?.isAdmin).toBe(true);
    expect(created?.approved).toBe(true);
  });

  it('does not promote someone else who registered the name', async () => {
    const user = await createUser('someone-elses-password');
    await seedDefaultAdmin(db);
    const after = await reload(user.id);
    expect(after.isAdmin).toBe(false);
  });

  it('restores the seeded account while its password still matches', async () => {
    const user = await createUser(PASSWORD);
    await seedDefaultAdmin(db);
    const after = await reload(user.id);
    expect(after.isAdmin).toBe(true);
    expect(after.approved).toBe(true);
    expect(after.enabled).toBe(true);
  });
});
