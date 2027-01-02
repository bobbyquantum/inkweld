import { eq, and, gte, gt, lt, sql, type SQL } from 'drizzle-orm';
import type { DatabaseInstance } from '../types/context';
import type { D1DatabaseInstance } from '../db/d1';
import { writingSessions } from '../db/schema/writing-sessions';
import { addDays, DAY_MS, dayIn } from '../utils/calendar-days';
import type { WritingStretch } from '../utils/word-ledger';
import { activityService } from './activity.service';

/** Who has written what, and where. */
export interface WrittenWords {
  projectId: string;
  elementId: string;
  userId: string;
  stretch: WritingStretch;
}

/** The last `count` days of the calendar in `timeZone`, today included. */
export interface LastDays {
  count: number;
  timeZone: string;
  now?: number;
}

export interface WrittenWordsByDay {
  totalWords: number;
  /** In the order of the calendar. Days without words are left out. */
  daily: Array<{ day: string; words: number }>;
}

interface WrittenRow {
  projectId: string;
  userId: string;
  day: string;
  words: number;
}

/**
 * Stores who has written how many words in which document, and adds them up for
 * the statistics.
 *
 * One row is one stretch of writing (`utils/word-ledger.ts`). It is written
 * when the connection to the document ends, or after a quarter of an hour. A
 * connection over which no words come, such as those of a sync, leaves none.
 */
class WritingSessionService {
  /**
   * Store a stretch of writing, and tell it in the project's activity feed
   * under the name that `elementName` finds. One that leaves as many words as
   * before is left out of both.
   */
  async record(
    db: DatabaseInstance,
    { projectId, elementId, userId, stretch }: WrittenWords,
    elementName: () => Promise<string | null>
  ): Promise<void> {
    const { startedAt, changedAt, startWordCount, endWordCount, wordsDelta } = stretch;
    if (wordsDelta === 0) return;
    await db.insert(writingSessions).values({
      projectId,
      elementId,
      userId,
      sessionStart: startedAt,
      sessionEnd: changedAt,
      startWordCount,
      endWordCount,
      wordsDelta,
    });
    await activityService.recordOrCoalesceEdit(db, {
      projectId,
      userId,
      entityId: elementId,
      entityName: await elementName(),
      wordsDelta,
      endWordCount,
      durationMs: changedAt - startedAt,
      at: changedAt,
    });
  }

  /** What was written in a project, day by day, and how much of it by whom. */
  async writtenInProject(
    db: DatabaseInstance,
    projectId: string,
    lastDays: LastDays
  ): Promise<WrittenWordsByDay & { contributors: Array<{ userId: string; words: number }> }> {
    const rows = await this.rowsOf(db, eq(writingSessions.projectId, projectId), lastDays);
    const words = sumBy(rows, (row) => row.userId);
    return {
      ...byDay(rows),
      contributors: Array.from(words, ([userId, total]) => ({ userId, words: total })),
    };
  }

  /**
   * What somebody has written themselves, day by day, and in how many
   * projects. What co-authors have written in the same projects is theirs.
   */
  async writtenByUser(
    db: DatabaseInstance,
    userId: string,
    lastDays: LastDays
  ): Promise<WrittenWordsByDay & { projectCount: number }> {
    const rows = await this.rowsOf(db, eq(writingSessions.userId, userId), lastDays);
    return { ...byDay(rows), projectCount: new Set(rows.map((row) => row.projectId)).size };
  }

  /** The stretches of writing that brought words on one of the last days. */
  private async rowsOf(
    db: DatabaseInstance,
    whose: SQL,
    { count, timeZone, now = Date.now() }: LastDays
  ): Promise<WrittenRow[]> {
    const dayOf = dayIn(timeZone);
    const firstDay = addDays(dayOf(now), 1 - count);
    const rows = await (db as D1DatabaseInstance)
      .select({
        projectId: writingSessions.projectId,
        userId: writingSessions.userId,
        sessionEnd: writingSessions.sessionEnd,
        words: writingSessions.wordsDelta,
      })
      .from(writingSessions)
      .where(
        and(
          whose,
          // A day more than needed, so that no zone cuts off the first one
          gte(writingSessions.sessionStart, now - (count + 1) * DAY_MS),
          gt(writingSessions.wordsDelta, 0)
        )
      );
    return rows.flatMap(({ projectId, userId, sessionEnd, words }) => {
      if (sessionEnd === null || words === null) return [];
      const day = dayOf(sessionEnd);
      return day < firstDay ? [] : [{ projectId, userId, day, words }];
    });
  }

  /**
   * Rows with a positive delta for one user across every project, whose
   * `sessionEnd` falls inside [fromMs, toMs), in no particular order. Used by
   * the profile activity grid, which buckets the rows by day in the viewer's
   * timezone — so bucketing is left to the caller here.
   */
  async positiveSessionsForUserBetween(
    db: DatabaseInstance,
    userId: string,
    fromMs: number,
    toMs: number
  ): Promise<Array<{ sessionStart: number; sessionEnd: number; wordsDelta: number }>> {
    const rows = await (db as D1DatabaseInstance)
      .select({
        sessionStart: writingSessions.sessionStart,
        sessionEnd: writingSessions.sessionEnd,
        wordsDelta: writingSessions.wordsDelta,
      })
      .from(writingSessions)
      .where(
        and(
          eq(writingSessions.userId, userId),
          gte(writingSessions.sessionEnd, fromMs),
          lt(writingSessions.sessionEnd, toMs),
          gt(writingSessions.wordsDelta, 0)
        )
      );
    return rows.filter(
      (r): r is { sessionStart: number; sessionEnd: number; wordsDelta: number } =>
        r.sessionEnd !== null && r.wordsDelta !== null
    );
  }

  /**
   * Earliest finished-session timestamp with a positive delta for a user, or
   * null when they have never written anything. Drives the year picker on
   * the profile.
   */
  async firstPositiveSessionForUser(
    db: DatabaseInstance,
    userId: string
  ): Promise<{ firstMs: number } | null> {
    const [row] = await (db as D1DatabaseInstance)
      .select({
        firstMs: sql<number | null>`MIN(${writingSessions.sessionEnd})`,
      })
      .from(writingSessions)
      .where(and(eq(writingSessions.userId, userId), gt(writingSessions.wordsDelta, 0)));
    if (!row || row.firstMs === null) return null;
    return { firstMs: Number(row.firstMs) };
  }
}

/** Adds up the words of the rows that `keyOf` puts together. */
function sumBy(rows: WrittenRow[], keyOf: (row: WrittenRow) => string): Map<string, number> {
  const sums = new Map<string, number>();
  for (const row of rows) {
    sums.set(keyOf(row), (sums.get(keyOf(row)) ?? 0) + row.words);
  }
  return sums;
}

function byDay(rows: WrittenRow[]): WrittenWordsByDay {
  const daily = Array.from(
    sumBy(rows, (row) => row.day),
    ([day, words]) => ({ day, words })
  );
  daily.sort((a, b) => a.day.localeCompare(b.day));
  return {
    totalWords: daily.reduce((total, { words }) => total + words, 0),
    daily,
  };
}

export const writingSessionService = new WritingSessionService();
