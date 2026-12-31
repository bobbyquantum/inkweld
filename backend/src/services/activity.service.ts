import { forEachSequential } from '@inkweld/async';
import { eq, desc, sql, and, between, lt, notInArray } from 'drizzle-orm';
import type { DatabaseInstance } from '../types/context';
import {
  activityEvents,
  type ActivityEvent,
  type ActivityEventType,
  type InsertActivityEvent,
} from '../db/schema/activity-events';
import type { ElementActivity } from '../utils/element-activity';
import { logger } from './logger.service';

const log = logger.child('Activity');

/** Default coalesce window for repeat document_edit events: 5 minutes (ms). */
export const DEFAULT_EDIT_COALESCE_WINDOW_MS = 5 * 60 * 1000;

/** Build a new {@link InsertActivityEvent} row with a fresh id and timestamp. */
function buildRow(fields: {
  projectId: string;
  userId?: string | null;
  actorLabel?: string | null;
  eventType: ActivityEventType;
  entityId?: string | null;
  entityName?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt?: number;
}): InsertActivityEvent {
  return {
    id: crypto.randomUUID(),
    projectId: fields.projectId,
    userId: fields.userId ?? null,
    actorLabel: fields.actorLabel ?? null,
    eventType: fields.eventType,
    entityId: fields.entityId ?? null,
    entityName: fields.entityName ?? null,
    metadata: fields.metadata ?? null,
    createdAt: fields.createdAt ?? Date.now(),
  };
}

/**
 * Append-only log of meaningful project events. Events are emitted as a
 * side effect by the route handler that performs the underlying mutation;
 * `record()` is best-effort and never throws to its caller — failures are
 * logged but do not roll back the originating action.
 *
 * Every mutation that writes a row here is something a human collaborator
 * might want to see in the activity feed (snapshots, comments, publishes,
 * collaborator changes, …).
 */
class ActivityService {
  /**
   * Emit an event. Swallows errors so a failed log write never blocks the
   * underlying user action.
   *
   * Either `userId` or `actorLabel` must be provided. For human users pass
   * `userId`; for non-user actors (e.g. MCP API keys) pass `actorLabel` with
   * the key's display name and omit `userId`.
   */
  async record(
    db: DatabaseInstance,
    data: {
      projectId: string;
      userId?: string | null;
      actorLabel?: string | null;
      eventType: ActivityEventType;
      entityId?: string | null;
      entityName?: string | null;
      metadata?: Record<string, unknown> | null;
    }
  ): Promise<void> {
    try {
      await db.insert(activityEvents).values(buildRow(data));
    } catch (err) {
      // Best-effort: never let activity logging break a user action.
      log.error('Failed to record activity event', err, {
        projectId: data.projectId,
        eventType: data.eventType,
      });
    }
  }

  /** {@link record} what one person has done, in this order. Never throws either. */
  async recordAll(
    db: DatabaseInstance,
    who: { projectId: string; userId: string },
    events: ElementActivity[]
  ): Promise<void> {
    await forEachSequential(events, (event) => this.record(db, { ...event, ...who }));
  }

  /**
   * Emit a `document_edit` event, coalescing with the most recent matching
   * event for the same `(projectId, userId|actorLabel, entityId)` if it
   * occurred within `windowMs` (default 5 min) of this one, which began
   * `durationMs` before it is over. On coalesce we accumulate `wordsDelta` and
   * `durationMs`, replace `endWordCount` with the latest value, refresh
   * `entityName` (in case the document was renamed), and bump `createdAt` so
   * the event re-surfaces at the top of feeds. Otherwise we insert a new row.
   *
   * Either `userId` or `actorLabel` must be provided (same contract as
   * {@link record}).
   *
   * Best-effort like {@link record}: failures are logged and swallowed.
   */
  async recordOrCoalesceEdit(
    db: DatabaseInstance,
    data: {
      projectId: string;
      userId?: string | null;
      actorLabel?: string | null;
      entityId: string;
      entityName?: string | null;
      wordsDelta: number;
      endWordCount: number;
      durationMs: number;
      windowMs?: number;
      /** When the edit was made (epoch ms), if it is only told afterwards. Default: now. */
      at?: number;
      /**
       * Extra metadata merged into the event row (e.g. `{ source: 'mcp',
       * format: 'markdown' }`). The coalesce accumulator preserves these
       * fields from the most recent call; the rolling `wordsDelta` /
       * `durationMs` / `endWordCount` fields are still summed/replaced
       * as before.
       */
      metadata?: Record<string, unknown> | null;
    }
  ): Promise<void> {
    const windowMs = data.windowMs ?? DEFAULT_EDIT_COALESCE_WINDOW_MS;
    const at = data.at ?? Date.now();

    // Build actor filter: match on userId when set, otherwise on actorLabel.
    const actorFilter = data.userId
      ? eq(activityEvents.userId, data.userId)
      : eq(activityEvents.actorLabel, data.actorLabel ?? '');

    try {
      // Find the most recent document_edit event for this (project, actor, entity)
      // within the coalesce window. We sort by createdAt DESC and take 1.
      const existing = await db
        .select()
        .from(activityEvents)
        .where(
          and(
            eq(activityEvents.projectId, data.projectId),
            actorFilter,
            eq(activityEvents.eventType, 'document_edit'),
            eq(activityEvents.entityId, data.entityId),
            between(activityEvents.createdAt, at - data.durationMs - windowMs, at + windowMs)
          )
        )
        .orderBy(desc(activityEvents.createdAt))
        .limit(1);

      if (existing.length > 0) {
        const prev = existing[0];
        const prevMeta = (prev.metadata ?? {}) as {
          wordsDelta?: number;
          durationMs?: number;
        };
        const mergedMetadata = {
          ...prevMeta,
          ...data.metadata,
          wordsDelta: (prevMeta.wordsDelta ?? 0) + data.wordsDelta,
          endWordCount: data.endWordCount,
          durationMs: (prevMeta.durationMs ?? 0) + data.durationMs,
          coalesced: true,
        };
        await db
          .update(activityEvents)
          .set({
            entityName: data.entityName ?? prev.entityName,
            metadata: mergedMetadata,
            createdAt: Math.max(prev.createdAt, at),
          })
          .where(eq(activityEvents.id, prev.id));
        return;
      }

      // No existing event in window — insert a fresh one.
      await db.insert(activityEvents).values(
        buildRow({
          projectId: data.projectId,
          userId: data.userId,
          actorLabel: data.actorLabel,
          eventType: 'document_edit',
          entityId: data.entityId,
          entityName: data.entityName,
          metadata: {
            ...data.metadata,
            wordsDelta: data.wordsDelta,
            endWordCount: data.endWordCount,
            durationMs: data.durationMs,
          },
          createdAt: at,
        })
      );
    } catch (err) {
      log.error('Failed to record/coalesce document_edit event', err, {
        projectId: data.projectId,
        entityId: data.entityId,
      });
    }
  }

  /** Recent events for a single project, newest first. */
  listForProject(
    db: DatabaseInstance,
    projectId: string,
    limit = 50,
    beforeTs?: number,
    excludeTypes: readonly ActivityEventType[] = []
  ): Promise<ActivityEvent[]> {
    const conditions = [eq(activityEvents.projectId, projectId)];
    if (beforeTs !== undefined) conditions.push(lt(activityEvents.createdAt, beforeTs));
    // Left out in the query, so a page is still `limit` events long
    if (excludeTypes.length > 0) {
      conditions.push(notInArray(activityEvents.eventType, [...excludeTypes]));
    }
    return db
      .select()
      .from(activityEvents)
      .where(and(...conditions))
      .orderBy(desc(activityEvents.createdAt))
      .limit(limit);
  }

  /** Recent events across an arbitrary set of project IDs (for the home dashboard). */
  listForProjects(
    db: DatabaseInstance,
    projectIds: string[],
    limit = 50,
    beforeTs?: number
  ): Promise<ActivityEvent[]> {
    if (projectIds.length === 0) return Promise.resolve([]);
    const filter =
      beforeTs === undefined
        ? sql`${activityEvents.projectId} IN ${projectIds}`
        : sql`${activityEvents.projectId} IN ${projectIds} AND ${activityEvents.createdAt} < ${beforeTs}`;
    return db
      .select()
      .from(activityEvents)
      .where(filter)
      .orderBy(desc(activityEvents.createdAt))
      .limit(limit);
  }
}

export const activityService = new ActivityService();
