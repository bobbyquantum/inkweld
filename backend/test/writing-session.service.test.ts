import { describe, it, expect, beforeAll, afterAll, beforeEach, mock } from 'bun:test';
import { eq } from 'drizzle-orm';

import { getDatabase } from '../src/db/index';
import type { DatabaseInstance } from '../src/types/context';
import { users, projects } from '../src/db/schema/index';
import { activityEvents } from '../src/db/schema/activity-events';
import { writingSessions } from '../src/db/schema/writing-sessions';
import { writingSessionService } from '../src/services/writing-session.service';
import type { WritingStretch } from '../src/utils/word-ledger';
import { projectService } from '../src/services/project.service';
import { startTestServer, stopTestServer } from './server-test-helper';

let db: DatabaseInstance;
const USER_ID = crypto.randomUUID();
const OTHER_USER_ID = crypto.randomUUID();
const USERNAME = 'wsuser';
const OTHER_USERNAME = 'wsother';
let PROJECT_ID: string;
let OTHER_PROJECT_ID: string;
const ELEMENT_ID = 'wsuser:proj:doc1/';

const DAY_MS = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  await startTestServer();
  db = getDatabase();

  await db.delete(users).where(eq(users.username, USERNAME));
  await db.delete(users).where(eq(users.username, OTHER_USERNAME));

  await db.insert(users).values({
    id: USER_ID,
    username: USERNAME,
    email: `${USERNAME}@example.com`,
    password: 'hashed',
    approved: true,
    enabled: true,
  });
  await db.insert(users).values({
    id: OTHER_USER_ID,
    username: OTHER_USERNAME,
    email: `${OTHER_USERNAME}@example.com`,
    password: 'hashed',
    approved: true,
    enabled: true,
  });

  const p1 = await projectService.create(db, {
    slug: 'ws-proj',
    title: 'WS Proj',
    userId: USER_ID,
  });
  PROJECT_ID = p1.id;
  const p2 = await projectService.create(db, {
    slug: 'ws-proj-2',
    title: 'WS Proj 2',
    userId: USER_ID,
  });
  OTHER_PROJECT_ID = p2.id;
});

afterAll(async () => {
  await db.delete(writingSessions).where(eq(writingSessions.projectId, PROJECT_ID));
  await db.delete(writingSessions).where(eq(writingSessions.projectId, OTHER_PROJECT_ID));
  await db.delete(projects).where(eq(projects.id, PROJECT_ID));
  await db.delete(projects).where(eq(projects.id, OTHER_PROJECT_ID));
  await db.delete(users).where(eq(users.id, USER_ID));
  await db.delete(users).where(eq(users.id, OTHER_USER_ID));
  await stopTestServer();
});

beforeEach(async () => {
  await db.delete(writingSessions).where(eq(writingSessions.projectId, PROJECT_ID));
  await db.delete(writingSessions).where(eq(writingSessions.projectId, OTHER_PROJECT_ID));
});

describe('WritingSessionService – record', () => {
  /** 12 minutes of writing that began at noon: 30 words, while somebody else wrote 15. */
  const stretch: WritingStretch = {
    startedAt: Date.UTC(2026, 11, 24, 12, 0),
    changedAt: Date.UTC(2026, 11, 24, 12, 12),
    startWordCount: 100,
    endWordCount: 145,
    wordsDelta: 30,
  };
  const written = { projectId: '', elementId: ELEMENT_ID, userId: USER_ID, stretch };

  const rows = () =>
    db.select().from(writingSessions).where(eq(writingSessions.projectId, PROJECT_ID));
  const feed = () =>
    db.select().from(activityEvents).where(eq(activityEvents.projectId, PROJECT_ID));

  beforeEach(async () => {
    written.projectId = PROJECT_ID;
    await db.delete(activityEvents).where(eq(activityEvents.projectId, PROJECT_ID));
  });

  it('stores who has written how many words, and when', async () => {
    await writingSessionService.record(db, written, () => Promise.resolve(null));

    expect(await rows()).toEqual([
      expect.objectContaining({
        projectId: PROJECT_ID,
        elementId: ELEMENT_ID,
        userId: USER_ID,
        sessionStart: stretch.startedAt,
        sessionEnd: stretch.changedAt,
        startWordCount: 100,
        endWordCount: 145,
        wordsDelta: 30,
      }),
    ]);
  });

  it('tells the feed at the time of the writing, with the name of the chapter', async () => {
    await writingSessionService.record(db, written, () => Promise.resolve('The Storm'));

    expect(await feed()).toEqual([
      expect.objectContaining({
        eventType: 'document_edit',
        userId: USER_ID,
        entityId: ELEMENT_ID,
        entityName: 'The Storm',
        createdAt: stretch.changedAt,
        metadata: { wordsDelta: 30, endWordCount: 145, durationMs: 12 * 60 * 1000 },
      }),
    ]);
  });

  it('stores words that were taken away', async () => {
    const shorter = { ...written, stretch: { ...stretch, endWordCount: 60, wordsDelta: -40 } };
    await writingSessionService.record(db, shorter, () => Promise.resolve(null));

    expect((await rows()).map(({ wordsDelta }) => wordsDelta)).toEqual([-40]);
    expect(await feed()).toHaveLength(1);
  });

  it('leaves out a connection that has brought no words', async () => {
    const elementName = mock(() => Promise.resolve('The Storm'));
    const formatted = { ...written, stretch: { ...stretch, wordsDelta: 0 } };
    await writingSessionService.record(db, formatted, elementName);

    expect(await rows()).toEqual([]);
    expect(await feed()).toEqual([]);
    expect(elementName).not.toHaveBeenCalled();
  });
});

describe('WritingSessionService – aggregations', () => {
  async function seedClosed(
    projectId: string,
    userId: string,
    delta: number,
    sessionEnd: number
  ): Promise<void> {
    await db.insert(writingSessions).values({
      id: crypto.randomUUID(),
      projectId,
      elementId: ELEMENT_ID,
      userId,
      sessionStart: sessionEnd - 1000,
      sessionEnd,
      startWordCount: 0,
      endWordCount: delta,
      wordsDelta: delta,
    });
  }

  it('dailyWordsForProject buckets only positive deltas by UTC day', async () => {
    const now = Date.now();
    await seedClosed(PROJECT_ID, USER_ID, 10, now);
    await seedClosed(PROJECT_ID, USER_ID, 5, now);
    await seedClosed(PROJECT_ID, USER_ID, -3, now); // negative excluded
    // Skip-open: an open session must not be counted
    await db.insert(writingSessions).values({
      projectId: PROJECT_ID,
      elementId: ELEMENT_ID,
      userId: USER_ID,
      sessionStart: now,
      startWordCount: 0,
    });

    const days = await writingSessionService.dailyWordsForProject(db, PROJECT_ID, now - DAY_MS);
    expect(days).toHaveLength(1);
    expect(days[0].words).toBe(15);
    expect(days[0].day).toBe(new Date(now).toISOString().slice(0, 10));
  });

  it('dailyWordsForProject excludes sessions older than sinceMs', async () => {
    const now = Date.now();
    await seedClosed(PROJECT_ID, USER_ID, 100, now - 10 * DAY_MS);
    await seedClosed(PROJECT_ID, USER_ID, 7, now);

    const days = await writingSessionService.dailyWordsForProject(db, PROJECT_ID, now - DAY_MS);
    const total = days.reduce((acc, d) => acc + d.words, 0);
    expect(total).toBe(7);
  });

  it('dailyWordsForProjects returns [] for an empty project list', async () => {
    const days = await writingSessionService.dailyWordsForProjects(db, [], 0);
    expect(days).toEqual([]);
  });

  it('dailyWordsForProjects sums across projects', async () => {
    const now = Date.now();
    await seedClosed(PROJECT_ID, USER_ID, 4, now);
    await seedClosed(OTHER_PROJECT_ID, USER_ID, 6, now);
    await seedClosed(OTHER_PROJECT_ID, USER_ID, -5, now); // excluded

    const days = await writingSessionService.dailyWordsForProjects(
      db,
      [PROJECT_ID, OTHER_PROJECT_ID],
      now - DAY_MS
    );
    const total = days.reduce((acc, d) => acc + d.words, 0);
    expect(total).toBe(10);
  });

  it('contributorTotalsForProject groups positive deltas by user', async () => {
    const now = Date.now();
    await seedClosed(PROJECT_ID, USER_ID, 30, now);
    await seedClosed(PROJECT_ID, USER_ID, 5, now);
    await seedClosed(PROJECT_ID, OTHER_USER_ID, 12, now);
    await seedClosed(PROJECT_ID, OTHER_USER_ID, -8, now); // excluded

    const totals = await writingSessionService.contributorTotalsForProject(
      db,
      PROJECT_ID,
      now - DAY_MS
    );
    const byUser = new Map(totals.map((t) => [t.userId, t.words]));
    expect(byUser.get(USER_ID)).toBe(35);
    expect(byUser.get(OTHER_USER_ID)).toBe(12);
  });

  it('totalWordsForProject sums daily totals', async () => {
    const now = Date.now();
    await seedClosed(PROJECT_ID, USER_ID, 11, now);
    await seedClosed(PROJECT_ID, USER_ID, 22, now);

    const total = await writingSessionService.totalWordsForProject(db, PROJECT_ID, now - DAY_MS);
    expect(total).toBe(33);
  });

  it('lastActivityByProject returns the latest end (or start) per project', async () => {
    const now = Date.now();
    await seedClosed(PROJECT_ID, USER_ID, 1, now - 5_000);
    await seedClosed(PROJECT_ID, USER_ID, 1, now - 1_000);
    await seedClosed(OTHER_PROJECT_ID, USER_ID, 1, now - 3_000);

    const map = await writingSessionService.lastActivityByProject(db, [
      PROJECT_ID,
      OTHER_PROJECT_ID,
    ]);
    expect(map.get(PROJECT_ID)).toBe(now - 1_000);
    expect(map.get(OTHER_PROJECT_ID)).toBe(now - 3_000);
  });

  it('lastActivityByProject returns empty Map for empty input', async () => {
    const map = await writingSessionService.lastActivityByProject(db, []);
    expect(map.size).toBe(0);
  });

  it('recentSessionsForProject returns sessions newest-first capped by limit', async () => {
    const now = Date.now();
    for (let i = 0; i < 5; i++) {
      await db.insert(writingSessions).values({
        id: crypto.randomUUID(),
        projectId: PROJECT_ID,
        elementId: ELEMENT_ID,
        userId: USER_ID,
        sessionStart: now - i * 1_000,
        sessionEnd: now - i * 1_000 + 100,
        startWordCount: 0,
        endWordCount: i,
        wordsDelta: i,
      });
    }
    const recent = await writingSessionService.recentSessionsForProject(db, PROJECT_ID, 3);
    expect(recent).toHaveLength(3);
    // Newest first
    expect(recent[0].sessionStart).toBeGreaterThan(recent[1].sessionStart);
    expect(recent[1].sessionStart).toBeGreaterThan(recent[2].sessionStart);
  });
});
