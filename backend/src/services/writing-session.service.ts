import { eq, and, desc, gte, gt, lt, sql } from 'drizzle-orm';
import type { DatabaseInstance } from '../types/context';
import type { D1DatabaseInstance } from '../db/d1';
import { writingSessions, type WritingSession } from '../db/schema/writing-sessions';
import type { WritingStretch } from '../utils/word-ledger';
import { activityService } from './activity.service';

/** Who has written what, and where. */
export interface WrittenWords {
  projectId: string;
  elementId: string;
  userId: string;
  stretch: WritingStretch;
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

  /**
   * Aggregate per-day word totals (sum of positive `wordsDelta`) for a
   * project over a sliding window. Returns an array sorted by day ascending
   * with no gaps for missing days (caller can fill).
   */
  async dailyWordsForProject(
    db: DatabaseInstance,
    projectId: string,
    sinceMs: number
  ): Promise<Array<{ day: string; words: number }>> {
    const rows = await (db as D1DatabaseInstance)
      .select({
        sessionEnd: writingSessions.sessionEnd,
        wordsDelta: writingSessions.wordsDelta,
      })
      .from(writingSessions)
      .where(
        and(
          eq(writingSessions.projectId, projectId),
          gte(writingSessions.sessionStart, sinceMs),
          gt(writingSessions.wordsDelta, 0)
        )
      );

    return aggregateDaily(rows);
  }

  /**
   * Daily totals across an arbitrary set of project IDs (used for the
   * cross-project home dashboard).
   */
  async dailyWordsForProjects(
    db: DatabaseInstance,
    projectIds: string[],
    sinceMs: number
  ): Promise<Array<{ day: string; words: number }>> {
    if (projectIds.length === 0) return [];
    const rows = await (db as D1DatabaseInstance)
      .select({
        sessionEnd: writingSessions.sessionEnd,
        wordsDelta: writingSessions.wordsDelta,
      })
      .from(writingSessions)
      .where(
        and(
          sql`${writingSessions.projectId} IN ${projectIds}`,
          gte(writingSessions.sessionStart, sinceMs),
          gt(writingSessions.wordsDelta, 0)
        )
      );

    return aggregateDaily(rows);
  }

  /**
   * Per-user totals (positive deltas only) for a project over a window.
   */
  async contributorTotalsForProject(
    db: DatabaseInstance,
    projectId: string,
    sinceMs: number
  ): Promise<Array<{ userId: string; words: number }>> {
    const rows = await (db as D1DatabaseInstance)
      .select({
        userId: writingSessions.userId,
        wordsDelta: writingSessions.wordsDelta,
      })
      .from(writingSessions)
      .where(
        and(
          eq(writingSessions.projectId, projectId),
          gte(writingSessions.sessionStart, sinceMs),
          gt(writingSessions.wordsDelta, 0)
        )
      );

    const totals = new Map<string, number>();
    for (const r of rows) {
      totals.set(r.userId, (totals.get(r.userId) ?? 0) + (r.wordsDelta ?? 0));
    }
    return Array.from(totals.entries()).map(([userId, words]) => ({ userId, words }));
  }

  /**
   * Total positive words written for a project since `sinceMs`.
   */
  async totalWordsForProject(
    db: DatabaseInstance,
    projectId: string,
    sinceMs: number
  ): Promise<number> {
    const days = await this.dailyWordsForProject(db, projectId, sinceMs);
    return days.reduce((acc, d) => acc + d.words, 0);
  }

  /**
   * Find the most recent session-end timestamp for each project in the set,
   * useful for ranking "most recently active" projects.
   */
  async lastActivityByProject(
    db: DatabaseInstance,
    projectIds: string[]
  ): Promise<Map<string, number>> {
    if (projectIds.length === 0) return new Map();
    const rows = await (db as D1DatabaseInstance)
      .select({
        projectId: writingSessions.projectId,
        ts: sql<number>`MAX(COALESCE(${writingSessions.sessionEnd}, ${writingSessions.sessionStart}))`,
      })
      .from(writingSessions)
      .where(sql`${writingSessions.projectId} IN ${projectIds}`)
      .groupBy(writingSessions.projectId);

    const map = new Map<string, number>();
    for (const r of rows) {
      if (r.ts) map.set(r.projectId, Number(r.ts));
    }
    return map;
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

  /** Most recent N sessions for a project (for an "active editors" indicator). */
  recentSessionsForProject(
    db: DatabaseInstance,
    projectId: string,
    limit = 20
  ): Promise<WritingSession[]> {
    return db
      .select()
      .from(writingSessions)
      .where(eq(writingSessions.projectId, projectId))
      .orderBy(desc(writingSessions.sessionStart))
      .limit(limit);
  }
}

/**
 * Bucket session rows into UTC day strings (YYYY-MM-DD), summing only
 * positive deltas. Sessions still open (sessionEnd null) are skipped.
 */
function aggregateDaily(
  rows: Array<{ sessionEnd: number | null; wordsDelta: number | null }>
): Array<{ day: string; words: number }> {
  const buckets = new Map<string, number>();
  for (const r of rows) {
    if (r.sessionEnd === null) continue;
    const day = new Date(r.sessionEnd).toISOString().slice(0, 10);
    buckets.set(day, (buckets.get(day) ?? 0) + (r.wordsDelta ?? 0));
  }
  return Array.from(buckets.entries())
    .map(([day, words]) => ({ day, words }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

export const writingSessionService = new WritingSessionService();
