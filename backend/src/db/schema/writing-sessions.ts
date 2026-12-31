import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
import { projects } from './projects';
import { users } from './users';

/**
 * Who has written how many words in which document, one row for each stretch
 * of writing (`utils/word-ledger.ts`): what somebody has written over one
 * connection to a document in about a quarter of an hour. Rows that follow
 * each other closely are one session for whoever has written them
 * (`services/profile-activity.service.ts`).
 *
 * - `sessionStart` and `sessionEnd` are the times of its first and its last
 *   change, so a tab that stays open for days counts for the day on which
 *   something was written in it.
 * - `wordsDelta` is what that person's own changes have added, less what they
 *   have taken away. It is not the difference of the two word counts, because
 *   others may have written at the same time.
 *
 * Rows of releases up to 1.0.0-beta.13 stand for whole connections. In those,
 * `sessionEnd`, `endWordCount` and `wordsDelta` are null when the end was never
 * noted, and most of them hold no words.
 *
 * Timestamps are stored in milliseconds (consistent with sibling tables like
 * document_snapshots and projects, NOT the seconds convention used by passkey
 * tables).
 */
export const writingSessions = sqliteTable(
  'writing_sessions',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    elementId: text('element_id', { length: 500 }).notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sessionStart: integer('session_start', { mode: 'number' }).notNull(),
    sessionEnd: integer('session_end', { mode: 'number' }),
    startWordCount: integer('start_word_count').notNull(),
    endWordCount: integer('end_word_count'),
    wordsDelta: integer('words_delta'),
  },
  (table) => ({
    projectIdx: index('writing_sessions_project_id_idx').on(table.projectId),
    userIdx: index('writing_sessions_user_id_idx').on(table.userId),
    elementIdx: index('writing_sessions_element_id_idx').on(table.elementId),
    projectStartIdx: index('writing_sessions_project_start_idx').on(
      table.projectId,
      table.sessionStart
    ),
  })
);

export type WritingSession = typeof writingSessions.$inferSelect;
export type InsertWritingSession = typeof writingSessions.$inferInsert;
