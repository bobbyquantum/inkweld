import { describe, it, expect } from 'bun:test';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { migrate } from 'drizzle-orm/bun-sqlite/migrator';
import { Database as BunDatabase } from 'bun:sqlite';
import { rmSync } from 'node:fs';
import * as schema from '../src/db/schema';
import { MIGRATIONS, migrationsBefore } from './migrations-helper';

const MIGRATION_TAG = '0008_comment_addresses';

describe(`migration ${MIGRATION_TAG}`, () => {
  it.each<[string, string, string, string]>([
    ['of a project that was renamed', 'lighthouse', 'ann:harbour:one', 'ann:lighthouse:one'],
    ['at its present address', 'lighthouse', 'ann:lighthouse:two', 'ann:lighthouse:two'],
    ['on a tab', 'lighthouse', 'ann:old:three#notes%3A1', 'ann:lighthouse:three#notes%3A1'],
    ['on an element with a colon in its id', 'lighthouse', 'ann:old:a:b', 'ann:lighthouse:a:b'],
    [
      'of a name that only starts like the new one',
      'lighthouse',
      'ann:lighthouse-2:four',
      'ann:lighthouse:four',
    ],
    ['with other letters', 'lighthouse', 'ann:Lighthouse:five', 'ann:lighthouse:five'],
    ['of another project', 'harbour', 'ann:harbour:six', 'ann:harbour:six'],
    ['without an address', 'harbour', 'six', 'six'],
    ['of somebody without a name', 'nameless', 'ann:old:seven', 'ann:old:seven'],
  ])('puts a comment %s where it is found', (_what, project, before, after) => {
    const sqlite = new BunDatabase(':memory:');
    const db = drizzle(sqlite, { schema });
    const older = migrationsBefore(MIGRATION_TAG);
    try {
      migrate(db, { migrationsFolder: older });
      sqlite.run(`insert into users (id, username) values ('ann', 'ann'), ('nobody', null)`);
      sqlite.run(
        `insert into projects (id, user_id, slug, title, created_date, updated_date) values
          ('lighthouse', 'ann', 'lighthouse', 'L', 0, 0),
          ('harbour', 'ann', 'harbour', 'H', 0, 0),
          ('nameless', 'nobody', 'nameless', 'N', 0, 0)`
      );
      sqlite.run(
        `insert into comment_threads (id, document_id, project_id, author_id, created_at, updated_at)
          values ('thread', ?, ?, 'ann', 0, 0)`,
        [before, project]
      );

      migrate(db, { migrationsFolder: MIGRATIONS });

      expect(db.select().from(schema.commentThreads).all()).toMatchObject([
        { id: 'thread', projectId: project, documentId: after },
      ]);
    } finally {
      rmSync(older, { recursive: true, force: true });
      sqlite.close();
    }
  });
});
