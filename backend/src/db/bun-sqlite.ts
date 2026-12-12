/**
 * Database initialization for Bun runtime using native bun:sqlite
 * This file can ONLY be imported in Bun-specific code paths
 */
import { drizzle, type BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import { Database as BunDatabase } from 'bun:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import * as schema from './schema';
import { config } from '../config/env';
import { logger } from '../services/logger.service';

const dbLogger = logger.child('Database');

let db: BunSQLiteDatabase<typeof schema> | null = null;
let sqlite: BunDatabase | null = null;
let migrationsApplied = false;

export async function setupBunDatabase(dbPath: string): Promise<BunSQLiteDatabase<typeof schema>> {
  if (db) return db;

  // Ensure directory exists for the database file (unless using :memory:)
  if (dbPath !== ':memory:') {
    const dbDir = dirname(dbPath);
    if (!existsSync(dbDir)) {
      mkdirSync(dbDir, { recursive: true });
      dbLogger.info(`Created directory: ${dbDir}`);
    }
  }

  sqlite = new BunDatabase(dbPath);
  // SQLite does not enforce foreign keys by default — required so
  // ON DELETE CASCADE on user-owned tables (passkeys, challenges, etc.)
  // actually fires when a user is removed.
  sqlite.exec('PRAGMA foreign_keys = ON');
  db = drizzle(sqlite, { schema });

  await runMigrations(db);

  // Seed default admin if configured
  await seedDefaultAdmin(db);

  return db;
}

export function getBunDatabase(): BunSQLiteDatabase<typeof schema> {
  if (!db) {
    throw new Error('Bun database not initialized. Call setupBunDatabase() first.');
  }
  return db;
}

export type BunDatabaseInstance = BunSQLiteDatabase<typeof schema>;

async function runMigrations(database: BunDatabaseInstance): Promise<void> {
  if (migrationsApplied) {
    return;
  }

  const migrationsFolder = process.env.DRIZZLE_MIGRATIONS_DIR || join(process.cwd(), 'drizzle');

  if (!existsSync(migrationsFolder)) {
    dbLogger.warn(
      `Migrations folder not found at "${migrationsFolder}". Skipping automatic migrations.`
    );
    migrationsApplied = true;
    return;
  }

  try {
    // Drizzle's migrate function handles tracking which migrations have been applied
    // It will only run migrations that haven't been applied yet via __drizzle_migrations table
    await migrate(database, { migrationsFolder });
    migrationsApplied = true;
    dbLogger.info('Migrations completed successfully');
  } catch (error) {
    // Any failure is fatal. This used to treat an "already exists" error as
    // "the database is already initialised" and mark migrations applied —
    // but migrate() runs every pending file in one call, so a collision in
    // migration N aborted N+1… as well, and the swallow then let the app boot
    // (and stay booted, since migrationsApplied was set) on a half-migrated
    // schema. Drizzle's __drizzle_migrations table already makes a fully
    // migrated database a no-op, so a genuine "already exists" means the
    // schema and the journal disagree, which must be fixed, not hidden.
    dbLogger.error('Failed to run migrations', error);
    throw error;
  }
}

/**
 * Seed default admin user if configured via environment variables.
 * This is useful for:
 * - Initial deployment bootstrapping (first admin)
 * - E2E testing (pre-configured admin user)
 *
 * Only creates the user if DEFAULT_ADMIN_USERNAME and DEFAULT_ADMIN_PASSWORD are set.
 * If the user already exists and its password still matches, it ensures they
 * have admin privileges.
 */
export async function seedDefaultAdmin(database: BunDatabaseInstance): Promise<void> {
  if (!config.defaultAdmin.enabled) {
    return;
  }

  const { configService } = await import('../services/config.service.js');
  if (await configService.getBoolean(database, 'OIDC_ONLY')) {
    dbLogger.info('Skipping default password admin because OIDC-only authentication is enabled');
    return;
  }

  const { username, password } = config.defaultAdmin;

  // Import userService dynamically to avoid circular dependency
  const { userService } = await import('../services/user.service.js');

  try {
    // Check if user already exists
    const existingUser = await userService.findByUsername(database, username);

    if (existingUser) {
      if (existingUser.isAdmin && existingUser.approved && existingUser.enabled) {
        return;
      }
      // Only restore the account this seeder made: one whose password is still
      // DEFAULT_ADMIN_PASSWORD. Someone who registered the name after the
      // seeded account was deleted or renamed must not be made admin.
      if (!(await userService.validatePassword(existingUser, password))) {
        dbLogger.warn(
          `Not promoting existing user "${username}": its password does not match DEFAULT_ADMIN_PASSWORD. ` +
            'Remove DEFAULT_ADMIN_USERNAME/DEFAULT_ADMIN_PASSWORD if this account is not the default admin.'
        );
        return;
      }
      await userService.setUserAdmin(database, existingUser.id, true);
      await userService.approveUser(database, existingUser.id);
      await userService.setUserEnabled(database, existingUser.id, true);
      dbLogger.info(`Updated existing user "${username}" to admin status`);
    } else {
      // Create new admin user
      const newUser = await userService.create(
        database,
        {
          username,
          password,
          email: `${username}@localhost`,
          name: username,
        },
        { autoApprove: true }
      );

      // Set as admin
      await userService.setUserAdmin(database, newUser.id, true);
      dbLogger.info(`Created default admin user "${username}"`);
    }
  } catch (error) {
    dbLogger.error('Failed to seed default admin', error);
    // Don't throw - this shouldn't prevent the app from starting
  }
}
