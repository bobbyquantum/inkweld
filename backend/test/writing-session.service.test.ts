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

describe('WritingSessionService – the last days', () => {
  const NOW = Date.UTC(2026, 2, 14, 18);
  const lastDays = (count: number, timeZone = 'UTC') => ({ count, timeZone, now: NOW });

  async function write(
    wordsDelta: number,
    { at = NOW, by = USER_ID, projectId = PROJECT_ID, startedAt = at - 1000 } = {}
  ): Promise<void> {
    await db.insert(writingSessions).values({
      projectId,
      elementId: ELEMENT_ID,
      userId: by,
      sessionStart: startedAt,
      sessionEnd: at,
      startWordCount: 100,
      endWordCount: 100 + wordsDelta,
      wordsDelta,
    });
  }

  it('adds up what was written in a project on each day, and how much by whom', async () => {
    await write(10);
    await write(5, { at: NOW - 60_000 });
    await write(12, { at: NOW - DAY_MS, by: OTHER_USER_ID });
    await write(3, { at: NOW - DAY_MS });
    await write(7, { projectId: OTHER_PROJECT_ID });

    const { totalWords, daily, contributors } = await writingSessionService.writtenInProject(
      db,
      PROJECT_ID,
      lastDays(30)
    );
    expect(totalWords).toBe(30);
    expect(daily).toEqual([
      { day: '2026-03-13', words: 15 },
      { day: '2026-03-14', words: 15 },
    ]);
    expect(contributors).toHaveLength(2);
    expect(contributors).toContainEqual({ userId: USER_ID, words: 18 });
    expect(contributors).toContainEqual({ userId: OTHER_USER_ID, words: 12 });
  });

  it('counts nothing for stretches that took words away or aren’t over', async () => {
    await write(10);
    await write(-3);
    await db.insert(writingSessions).values({
      projectId: PROJECT_ID,
      elementId: ELEMENT_ID,
      userId: USER_ID,
      sessionStart: NOW,
      startWordCount: 0,
    });

    expect(
      (await writingSessionService.writtenInProject(db, PROJECT_ID, lastDays(1))).totalWords
    ).toBe(10);
  });

  it('counts whole days, today included', async () => {
    await write(1, { at: Date.UTC(2026, 2, 12, 23, 59) });
    await write(20, { at: Date.UTC(2026, 2, 13, 0, 1), startedAt: Date.UTC(2026, 2, 12, 23, 50) });
    await write(300);

    const { daily } = await writingSessionService.writtenInProject(db, PROJECT_ID, lastDays(2));
    expect(daily).toEqual([
      { day: '2026-03-13', words: 20 },
      { day: '2026-03-14', words: 300 },
    ]);
  });

  it('begins the days at midnight in the time zone', async () => {
    // In Tokyo it is 3 in the morning of the 15th, and the 14th began 27 hours ago
    await write(1, { at: Date.UTC(2026, 2, 13, 14, 59) });
    await write(20, { at: Date.UTC(2026, 2, 13, 15, 1) });
    await write(300, { at: Date.UTC(2026, 2, 14, 15, 1) });

    const tokyo = await writingSessionService.writtenInProject(
      db,
      PROJECT_ID,
      lastDays(2, 'Asia/Tokyo')
    );
    expect(tokyo.daily).toEqual([
      { day: '2026-03-14', words: 20 },
      { day: '2026-03-15', words: 300 },
    ]);
    // In Honolulu it is still 8 in the morning of the 14th, which began 8 hours ago
    const honolulu = await writingSessionService.writtenInProject(
      db,
      PROJECT_ID,
      lastDays(1, 'Pacific/Honolulu')
    );
    expect(honolulu.daily).toEqual([{ day: '2026-03-14', words: 300 }]);
  });

  it('counts for somebody only what they have written themselves, in all projects', async () => {
    await write(7);
    await write(3);
    await write(4, { projectId: OTHER_PROJECT_ID, at: NOW - DAY_MS });
    await write(500, { by: OTHER_USER_ID });

    expect(await writingSessionService.writtenByUser(db, USER_ID, lastDays(30))).toEqual({
      projectCount: 2,
      totalWords: 14,
      daily: [
        { day: '2026-03-13', words: 4 },
        { day: '2026-03-14', words: 10 },
      ],
    });
    expect(await writingSessionService.writtenByUser(db, USER_ID, lastDays(1))).toMatchObject({
      projectCount: 1,
      totalWords: 10,
    });
  });
});
