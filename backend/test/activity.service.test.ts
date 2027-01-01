import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/bun-sqlite';

import { getDatabase } from '../src/db/index';
import type { DatabaseInstance } from '../src/types/context';
import * as schema from '../src/db/schema/index';
import { users, projects, projectCollaborators } from '../src/db/schema/index';
import { activityEvents } from '../src/db/schema/activity-events';
import { activityService } from '../src/services/activity.service';
import { projectService } from '../src/services/project.service';
import { startTestServer, stopTestServer } from './server-test-helper';

let db: DatabaseInstance;
const USER_ID = crypto.randomUUID();
const USERNAME = 'actuser';
let PROJECT_A: string;
let PROJECT_B: string;

beforeAll(async () => {
  await startTestServer();
  db = getDatabase();
  await db.delete(users).where(eq(users.username, USERNAME));
  await db.insert(users).values({
    id: USER_ID,
    username: USERNAME,
    email: `${USERNAME}@example.com`,
    password: 'hashed',
    approved: true,
    enabled: true,
  });
  const p1 = await projectService.create(db, {
    slug: 'act-a',
    title: 'Act A',
    userId: USER_ID,
  });
  PROJECT_A = p1.id;
  const p2 = await projectService.create(db, {
    slug: 'act-b',
    title: 'Act B',
    userId: USER_ID,
  });
  PROJECT_B = p2.id;
});

afterAll(async () => {
  await db.delete(activityEvents).where(eq(activityEvents.projectId, PROJECT_A));
  await db.delete(activityEvents).where(eq(activityEvents.projectId, PROJECT_B));
  await db.delete(projects).where(eq(projects.id, PROJECT_A));
  await db.delete(projects).where(eq(projects.id, PROJECT_B));
  await db.delete(users).where(eq(users.id, USER_ID));
  await stopTestServer();
});

beforeEach(async () => {
  await db.delete(activityEvents).where(eq(activityEvents.projectId, PROJECT_A));
  await db.delete(activityEvents).where(eq(activityEvents.projectId, PROJECT_B));
});

describe('ActivityService – record', () => {
  it('persists an event with all fields populated', async () => {
    await activityService.record(db, {
      projectId: PROJECT_A,
      userId: USER_ID,
      eventType: 'snapshot_created',
      entityId: 'el-1',
      entityName: 'Chapter 1',
      metadata: { foo: 'bar' },
    });

    const rows = await db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.projectId, PROJECT_A));
    expect(rows).toHaveLength(1);
    expect(rows[0].eventType).toBe('snapshot_created');
    expect(rows[0].entityId).toBe('el-1');
    expect(rows[0].entityName).toBe('Chapter 1');
    expect(rows[0].metadata).toEqual({ foo: 'bar' });
    expect(rows[0].createdAt).toBeGreaterThan(0);
  });

  it('persists an event with optional fields omitted (defaults to null)', async () => {
    await activityService.record(db, {
      projectId: PROJECT_A,
      userId: USER_ID,
      eventType: 'document_edit',
    });
    const rows = await db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.projectId, PROJECT_A));
    expect(rows).toHaveLength(1);
    expect(rows[0].entityId).toBeNull();
    expect(rows[0].entityName).toBeNull();
    expect(rows[0].metadata).toBeNull();
  });

  it('does not throw when given an invalid project id (best-effort logging)', async () => {
    // Should swallow the FK violation and not throw.
    await expect(
      activityService.record(db, {
        projectId: crypto.randomUUID(), // does not exist
        userId: USER_ID,
        eventType: 'document_edit',
      })
    ).resolves.toBeUndefined();
  });
});

describe('ActivityService – listForProject', () => {
  async function seed(projectId: string, eventType: string, createdAt: number): Promise<string> {
    const id = crypto.randomUUID();
    await db.insert(activityEvents).values({
      id,
      projectId,
      userId: USER_ID,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      eventType: eventType as any,
      entityId: null,
      entityName: null,
      metadata: null,
      createdAt,
    });
    return id;
  }

  it('returns events newest-first', async () => {
    const now = Date.now();
    await seed(PROJECT_A, 'document_edit', now - 3_000);
    await seed(PROJECT_A, 'snapshot_created', now - 1_000);
    await seed(PROJECT_A, 'comment_thread_created', now - 2_000);

    const events = await activityService.listForProject(db, PROJECT_A);
    expect(events).toHaveLength(3);
    expect(events[0].eventType).toBe('snapshot_created');
    expect(events[1].eventType).toBe('comment_thread_created');
    expect(events[2].eventType).toBe('document_edit');
  });

  it('goes on where a page ended', async () => {
    const now = Date.now();
    const tsList = [now, now - 1_000, now - 2_000, now - 3_000, now - 4_000];
    for (const ts of tsList) await seed(PROJECT_A, 'document_edit', ts);

    const page1 = await activityService.listForProject(db, PROJECT_A, { limit: 2 });
    expect(page1.map((event) => event.createdAt)).toEqual([now, now - 1_000]);

    const page2 = await activityService.listForProject(db, PROJECT_A, {
      limit: 2,
      before: page1[1],
    });
    expect(page2.map((event) => event.createdAt)).toEqual([now - 2_000, now - 3_000]);
  });

  it('shows each event of one moment on one of the pages', async () => {
    const now = Date.now();
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push(await seed(PROJECT_A, 'element_created', now));
    await seed(PROJECT_A, 'document_edit', now - 1);

    const page1 = await activityService.listForProject(db, PROJECT_A, { limit: 3 });
    const page2 = await activityService.listForProject(db, PROJECT_A, {
      limit: 3,
      before: page1[2],
    });
    const page3 = await activityService.listForProject(db, PROJECT_A, {
      limit: 3,
      before: page2[2],
    });
    const shown = [...page1, ...page2, ...page3];
    expect(shown.slice(0, 7).map((event) => event.id)).toEqual(ids.toSorted().toReversed());
    expect(shown.slice(7).map((event) => event.eventType)).toEqual(['document_edit']);
  });

  it('goes on with earlier events when only the moment is known', async () => {
    const now = Date.now();
    await seed(PROJECT_A, 'document_edit', now);
    await seed(PROJECT_A, 'document_edit', now);
    await seed(PROJECT_A, 'element_created', now - 1);

    const events = await activityService.listForProject(db, PROJECT_A, {
      before: { createdAt: now },
    });
    expect(events.map((event) => event.eventType)).toEqual(['element_created']);
  });

  it('fills a page with events of the kinds that were asked for', async () => {
    const now = Date.now();
    await seed(PROJECT_A, 'document_edit', now - 3_000);
    await seed(PROJECT_A, 'element_created', now - 2_000);
    await seed(PROJECT_A, 'snapshot_created', now - 1_000);
    await seed(PROJECT_A, 'collaborator_joined', now);

    const events = await activityService.listForProject(db, PROJECT_A, {
      limit: 2,
      eventTypes: ['document_edit', 'element_created'],
    });
    expect(events.map((event) => event.eventType)).toEqual(['element_created', 'document_edit']);
  });

  it('does not return events from other projects', async () => {
    const now = Date.now();
    await seed(PROJECT_A, 'document_edit', now);
    await seed(PROJECT_B, 'document_edit', now);

    const events = await activityService.listForProject(db, PROJECT_A);
    expect(events).toHaveLength(1);
    expect(events[0].projectId).toBe(PROJECT_A);
  });

  it('returns [] when project has no events', async () => {
    const events = await activityService.listForProject(db, PROJECT_A);
    expect(events).toEqual([]);
  });
});

describe('ActivityService – listForUser', () => {
  const OTHER_ID = crypto.randomUUID();
  const OTHER = 'actother';
  let SHARED: string;
  let INVITED: string;
  let FOREIGN: string;

  async function seed(projectId: string, createdAt: number): Promise<void> {
    await db
      .insert(activityEvents)
      .values({ projectId, userId: USER_ID, eventType: 'document_edit', createdAt });
  }

  const invite = (projectId: string, status: 'accepted' | 'pending') =>
    db.insert(projectCollaborators).values({
      projectId,
      userId: USER_ID,
      role: 'viewer',
      status,
      invitedAt: Date.now(),
    });

  beforeAll(async () => {
    await db.insert(users).values({ id: OTHER_ID, username: OTHER, enabled: true });
    const create = async (slug: string) =>
      (await projectService.create(db, { slug, title: `Act ${slug}`, userId: OTHER_ID })).id;
    SHARED = await create('act-shared');
    INVITED = await create('act-invited');
    FOREIGN = await create('act-foreign');
    await invite(SHARED, 'accepted');
    await invite(INVITED, 'pending');
  });

  afterAll(async () => {
    await db.delete(projects).where(eq(projects.userId, OTHER_ID));
    await db.delete(users).where(eq(users.id, OTHER_ID));
  });

  beforeEach(async () => {
    for (const id of [SHARED, INVITED, FOREIGN]) {
      await db.delete(activityEvents).where(eq(activityEvents.projectId, id));
    }
  });

  it('merges the events of own and shared projects, newest first', async () => {
    const now = Date.now();
    await seed(PROJECT_A, now - 3_000);
    await seed(PROJECT_B, now - 2_000);
    await seed(SHARED, now - 1_000);
    await seed(INVITED, now);
    await seed(FOREIGN, now);

    const found = await activityService.listForUser(db, USER_ID);
    expect(found.map(({ event }) => event.createdAt)).toEqual([
      now - 1_000,
      now - 2_000,
      now - 3_000,
    ]);
    expect(found.map(({ project }) => project)).toEqual([
      { slug: 'act-shared', title: 'Act act-shared', ownerUsername: OTHER },
      { slug: 'act-b', title: 'Act B', ownerUsername: USERNAME },
      { slug: 'act-a', title: 'Act A', ownerUsername: USERNAME },
    ]);
  });

  it('goes on where a page ended, whichever project the events are of', async () => {
    const now = Date.now();
    for (const projectId of [PROJECT_A, PROJECT_B, SHARED]) {
      await seed(projectId, now);
      await seed(projectId, now - 1_000);
    }

    const page1 = await activityService.listForUser(db, USER_ID, { limit: 4 });
    const page2 = await activityService.listForUser(db, USER_ID, {
      limit: 4,
      before: page1[3].event,
    });
    const shown = [...page1, ...page2].map(({ event }) => event);
    expect(shown.map((event) => event.createdAt)).toEqual([
      ...[now, now, now],
      ...[now - 1_000, now - 1_000, now - 1_000],
    ]);
    expect(new Set(shown.map((event) => event.id)).size).toBe(6);
  });

  it('has nothing for somebody without a project', async () => {
    await seed(PROJECT_A, Date.now());
    expect(await activityService.listForUser(db, crypto.randomUUID())).toEqual([]);
  });

  it('asks with a handful of values, however many projects there are', async () => {
    // D1 refuses a query with more than 100 of them
    const counts: number[] = [];
    const counted = drizzle((db as unknown as { $client: Database }).$client, {
      schema,
      logger: { logQuery: (_query, params) => counts.push(params.length) },
    });
    const many = Array.from({ length: 120 }, (_, n) => `act-many-${n}`);
    for (const slug of many) {
      const { id } = await projectService.create(db, { slug, title: slug, userId: USER_ID });
      await seed(id, Date.now());
    }

    expect(await activityService.listForUser(counted, USER_ID, { limit: 100 })).toHaveLength(100);
    expect(Math.max(...counts)).toBeLessThan(10);

    for (const slug of many) await db.delete(projects).where(eq(projects.slug, slug));
  });
});

describe('ActivityService – recordOrCoalesceEdit', () => {
  it('inserts a new event when no recent matching event exists', async () => {
    await activityService.recordOrCoalesceEdit(db, {
      projectId: PROJECT_A,
      userId: USER_ID,
      entityId: 'el-coalesce-1',
      entityName: 'Chapter One',
      wordsDelta: 42,
      endWordCount: 142,
      durationMs: 30_000,
    });

    const rows = await db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.projectId, PROJECT_A));
    expect(rows).toHaveLength(1);
    expect(rows[0].eventType).toBe('document_edit');
    expect(rows[0].entityId).toBe('el-coalesce-1');
    expect(rows[0].entityName).toBe('Chapter One');
    expect(rows[0].metadata).toEqual({
      wordsDelta: 42,
      endWordCount: 142,
      durationMs: 30_000,
    });
  });

  it('coalesces a second edit within the window into the existing row', async () => {
    await activityService.recordOrCoalesceEdit(db, {
      projectId: PROJECT_A,
      userId: USER_ID,
      entityId: 'el-coalesce-2',
      entityName: 'Chapter Two',
      wordsDelta: 100,
      endWordCount: 500,
      durationMs: 60_000,
    });
    await activityService.recordOrCoalesceEdit(db, {
      projectId: PROJECT_A,
      userId: USER_ID,
      entityId: 'el-coalesce-2',
      entityName: 'Chapter Two', // same name
      wordsDelta: 25,
      endWordCount: 525,
      durationMs: 15_000,
    });

    const rows = await db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.projectId, PROJECT_A));
    expect(rows).toHaveLength(1);
    expect(rows[0].metadata).toMatchObject({
      wordsDelta: 125,
      endWordCount: 525,
      durationMs: 75_000,
      coalesced: true,
    });
  });

  it('refreshes entityName on coalesce when the document was renamed', async () => {
    await activityService.recordOrCoalesceEdit(db, {
      projectId: PROJECT_A,
      userId: USER_ID,
      entityId: 'el-rename',
      entityName: 'Old Title',
      wordsDelta: 10,
      endWordCount: 10,
      durationMs: 1_000,
    });
    await activityService.recordOrCoalesceEdit(db, {
      projectId: PROJECT_A,
      userId: USER_ID,
      entityId: 'el-rename',
      entityName: 'New Title',
      wordsDelta: 5,
      endWordCount: 15,
      durationMs: 500,
    });

    const rows = await db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.projectId, PROJECT_A));
    expect(rows).toHaveLength(1);
    expect(rows[0].entityName).toBe('New Title');
  });

  it('inserts a new event when the previous one is outside the window', async () => {
    await activityService.recordOrCoalesceEdit(db, {
      projectId: PROJECT_A,
      userId: USER_ID,
      entityId: 'el-window',
      entityName: 'Old Edit',
      wordsDelta: 30,
      endWordCount: 30,
      durationMs: 5_000,
    });
    // Backdate the existing row so it falls outside a tiny coalesce window.
    await db
      .update(activityEvents)
      .set({ createdAt: Date.now() - 60_000 })
      .where(eq(activityEvents.projectId, PROJECT_A));

    await activityService.recordOrCoalesceEdit(db, {
      projectId: PROJECT_A,
      userId: USER_ID,
      entityId: 'el-window',
      entityName: 'Old Edit',
      wordsDelta: 7,
      endWordCount: 37,
      durationMs: 2_000,
      windowMs: 1_000, // 1 second — older row is stale
    });

    const rows = await db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.projectId, PROJECT_A));
    expect(rows).toHaveLength(2);
  });

  describe('for an edit that is only told afterwards', () => {
    const NOON = Date.UTC(2026, 11, 24, 12);
    const MINUTE_MS = 60_000;

    /** Ten words in ten minutes of writing, over this many minutes after noon. */
    const edit = (minutes: number) =>
      activityService.recordOrCoalesceEdit(db, {
        projectId: PROJECT_A,
        userId: USER_ID,
        entityId: 'el-later',
        entityName: 'Chapter Two',
        wordsDelta: 10,
        endWordCount: 100 + minutes,
        durationMs: 10 * MINUTE_MS,
        at: NOON + minutes * MINUTE_MS,
      });

    const feed = async () => {
      const rows = await db
        .select()
        .from(activityEvents)
        .where(eq(activityEvents.projectId, PROJECT_A))
        .orderBy(activityEvents.createdAt);
      return rows.map(({ createdAt, metadata }) => [
        (createdAt - NOON) / MINUTE_MS,
        (metadata as { wordsDelta: number }).wordsDelta,
      ]);
    };

    it('stands in the feed at the time when it was made', async () => {
      await edit(0);
      expect(await feed()).toEqual([[0, 10]]);
    });

    it.each([
      ['it goes on after', [0, 10], [[10, 20]]],
      ['it begins five minutes after', [0, 15], [[15, 20]]],
      // Over two connections, of which the one that closed first is told last
      ['was over five minutes later', [5, 0], [[5, 20]]],
    ])('joins an edit that %s', async (_when, times, expected) => {
      await edit(times[0]);
      await edit(times[1]);
      expect(await feed()).toEqual(expected);
    });

    it.each([
      ['earlier', [0, 16]],
      ['later', [16, 0]],
    ])('stays apart from one that was made more than five minutes %s', async (_when, times) => {
      await edit(times[0]);
      await edit(times[1]);
      expect(await feed()).toEqual([
        [0, 10],
        [16, 10],
      ]);
    });
  });

  it('does not coalesce edits by different users on the same element', async () => {
    const OTHER_USER_ID = crypto.randomUUID();
    await db.insert(users).values({
      id: OTHER_USER_ID,
      username: 'other-actuser',
      email: 'other-actuser@example.com',
      password: 'hashed',
      approved: true,
      enabled: true,
    });
    try {
      await activityService.recordOrCoalesceEdit(db, {
        projectId: PROJECT_A,
        userId: USER_ID,
        entityId: 'el-multiuser',
        entityName: 'Shared Doc',
        wordsDelta: 10,
        endWordCount: 10,
        durationMs: 1_000,
      });
      await activityService.recordOrCoalesceEdit(db, {
        projectId: PROJECT_A,
        userId: OTHER_USER_ID,
        entityId: 'el-multiuser',
        entityName: 'Shared Doc',
        wordsDelta: 20,
        endWordCount: 30,
        durationMs: 2_000,
      });

      const rows = await db
        .select()
        .from(activityEvents)
        .where(eq(activityEvents.projectId, PROJECT_A));
      expect(rows).toHaveLength(2);
    } finally {
      await db.delete(users).where(eq(users.id, OTHER_USER_ID));
    }
  });

  it('does not throw on invalid project id (best-effort)', async () => {
    await expect(
      activityService.recordOrCoalesceEdit(db, {
        projectId: crypto.randomUUID(),
        userId: USER_ID,
        entityId: 'el-bad',
        entityName: null,
        wordsDelta: 1,
        endWordCount: 1,
        durationMs: 1,
      })
    ).resolves.toBeUndefined();
  });

  it('persists extra metadata fields supplied by the caller (e.g. MCP source)', async () => {
    await activityService.recordOrCoalesceEdit(db, {
      projectId: PROJECT_A,
      userId: USER_ID,
      entityId: 'el-meta-1',
      entityName: 'Chapter Meta',
      wordsDelta: 12,
      endWordCount: 88,
      durationMs: 4_000,
      metadata: { source: 'mcp', format: 'markdown' },
    });

    const rows = await db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.projectId, PROJECT_A));
    expect(rows).toHaveLength(1);
    expect(rows[0].metadata).toEqual({
      source: 'mcp',
      format: 'markdown',
      wordsDelta: 12,
      endWordCount: 88,
      durationMs: 4_000,
    });
  });

  it('coalesces extra metadata fields from the most recent call', async () => {
    await activityService.recordOrCoalesceEdit(db, {
      projectId: PROJECT_A,
      userId: USER_ID,
      entityId: 'el-meta-2',
      entityName: 'Chapter Meta 2',
      wordsDelta: 5,
      endWordCount: 5,
      durationMs: 1_000,
      metadata: { source: 'mcp', format: 'prosemirror_xml' },
    });
    // Second edit reports an unreliable pre-update read (the
    // `previousWordCountEstimated: true` flag the MCP tool sets when
    // runtimeGetDocumentContent throws). The coalesced row should carry
    // the latest metadata while still summing wordsDelta/durationMs.
    await activityService.recordOrCoalesceEdit(db, {
      projectId: PROJECT_A,
      userId: USER_ID,
      entityId: 'el-meta-2',
      entityName: 'Chapter Meta 2',
      wordsDelta: 10,
      endWordCount: 15,
      durationMs: 2_000,
      metadata: {
        source: 'mcp',
        format: 'markdown',
        previousWordCountEstimated: true,
      },
    });

    const rows = await db
      .select()
      .from(activityEvents)
      .where(eq(activityEvents.projectId, PROJECT_A));
    expect(rows).toHaveLength(1);
    expect(rows[0].metadata).toMatchObject({
      source: 'mcp',
      format: 'markdown',
      previousWordCountEstimated: true,
      wordsDelta: 15,
      endWordCount: 15,
      durationMs: 3_000,
      coalesced: true,
    });
  });
});
