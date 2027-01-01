import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { eq } from 'drizzle-orm';
import { getDatabase } from '../src/db/index';
import { projects, users } from '../src/db/schema/index';
import { writingSessions } from '../src/db/schema/writing-sessions';
import { profileActivityService } from '../src/services/profile-activity.service';
import { writingSessionService } from '../src/services/writing-session.service';
import { addDays } from '../src/utils/calendar-days';
import { startTestServer, stopTestServer } from './server-test-helper';

const USER_ID = crypto.randomUUID();
const PROJECT_ID = crypto.randomUUID();

const noonOf = (day: string): number => Date.parse(`${day}T12:00:00Z`);

describe('ProfileActivityService – yearForUser', () => {
  beforeAll(async () => {
    await startTestServer();
    const db = getDatabase();
    await db.insert(users).values({ id: USER_ID, username: 'streakwriter', enabled: true });
    await db.insert(projects).values({
      id: PROJECT_ID,
      slug: 'streaks',
      title: 'Streaks',
      userId: USER_ID,
      createdDate: 1,
      updatedDate: 1,
    });
  });

  afterAll(async () => {
    const db = getDatabase();
    await db.delete(writingSessions).where(eq(writingSessions.userId, USER_ID));
    await db.delete(projects).where(eq(projects.id, PROJECT_ID));
    await db.delete(users).where(eq(users.id, USER_ID));
    await stopTestServer();
  });

  beforeEach(async () => {
    await getDatabase().delete(writingSessions).where(eq(writingSessions.userId, USER_ID));
  });

  /** Ten words at each of these moments. */
  async function write(...moments: number[]): Promise<void> {
    await getDatabase()
      .insert(writingSessions)
      .values(
        moments.map((at) => ({
          projectId: PROJECT_ID,
          elementId: 'chapter',
          userId: USER_ID,
          sessionStart: at - 1000,
          sessionEnd: at,
          startWordCount: 0,
          endWordCount: 10,
          wordsDelta: 10,
        }))
      );
  }

  const yearOn = (today: string, year = Number(today.slice(0, 4)), timeZone = 'UTC') =>
    profileActivityService.yearForUser(getDatabase(), USER_ID, year, timeZone, noonOf(today));

  it('counts a streak across New Year in full, in both years', async () => {
    await write(...['2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02'].map(noonOf));

    const begun = await yearOn('2026-01-02');
    expect(begun).toMatchObject({ currentStreak: 4, longestStreak: 4 });
    // The days and words stay those of the year
    expect(begun).toMatchObject({ activeDays: 2, totalWords: 20 });
    expect(begun.days).toHaveLength(365);

    const past = await yearOn('2026-01-02', 2025);
    expect(past).toMatchObject({ currentStreak: 4, longestStreak: 4 });
    expect(past).toMatchObject({ activeDays: 2, totalWords: 20 });
  });

  it('keeps the current streak until a whole day has gone by without words', async () => {
    await write(...['2026-03-05', '2026-03-06', '2026-03-07'].map(noonOf));

    expect((await yearOn('2026-03-07')).currentStreak).toBe(3);
    expect((await yearOn('2026-03-08')).currentStreak).toBe(3);
    expect((await yearOn('2026-03-09')).currentStreak).toBe(0);
    expect((await yearOn('2026-03-09')).longestStreak).toBe(3);
  });

  it('keeps a streak on New Year’s Day before anything is written', async () => {
    await write(...['2025-12-30', '2025-12-31'].map(noonOf));

    const begun = await yearOn('2026-01-01');
    expect(begun).toMatchObject({ currentStreak: 2, longestStreak: 0, activeDays: 0 });
  });

  it('finds the longest of several streaks', async () => {
    await write(
      ...['2026-01-01', '2026-01-02'].map(noonOf),
      ...['2026-01-04', '2026-01-05', '2026-01-06'].map(noonOf),
      noonOf('2026-01-08')
    );

    expect(await yearOn('2026-05-01')).toMatchObject({ currentStreak: 0, longestStreak: 3 });
  });

  it('counts a streak that is longer than a year', async () => {
    const today = '2026-02-10';
    await write(...Array.from({ length: 800 }, (_, n) => noonOf(addDays(today, -n))));

    expect(await yearOn(today)).toMatchObject({ currentStreak: 800, longestStreak: 800 });
    expect(await yearOn(today, 2025)).toMatchObject({ activeDays: 365, longestStreak: 800 });
  });

  it('gives the last evening of a year to the year of the writer', async () => {
    await write(Date.UTC(2025, 11, 31, 23, 30));

    const london = await yearOn('2026-01-01', 2025, 'Europe/London');
    expect(london.days.at(-1)).toEqual({ day: '2025-12-31', words: 10, sessions: 1 });
    const tokyo = await yearOn('2026-01-01', 2026, 'Asia/Tokyo');
    expect(tokyo.days[0]).toEqual({ day: '2026-01-01', words: 10, sessions: 1 });
    expect(tokyo).toMatchObject({ currentStreak: 1, longestStreak: 1, availableYears: [2026] });
    expect((await yearOn('2026-01-01', 2025, 'Asia/Tokyo')).totalWords).toBe(0);
  });

  it('counts New Year’s Eve west of Greenwich, where it is next year already', async () => {
    await write(Date.UTC(2026, 0, 1, 5));

    const year = await profileActivityService.yearForUser(
      getDatabase(),
      USER_ID,
      2025,
      'America/Los_Angeles',
      Date.UTC(2026, 0, 1, 6)
    );
    expect(year.days.at(-1)).toEqual({ day: '2025-12-31', words: 10, sessions: 1 });
    expect(year).toMatchObject({ currentStreak: 1, availableYears: [2025] });
  });

  it('fetches a year once, and no others than it needs', async () => {
    await write(...['2026-03-05', '2026-03-06', '2026-03-07'].map(noonOf));
    const fetchRows = spyOn(writingSessionService, 'positiveSessionsForUserBetween');
    try {
      expect(await yearOn('2026-03-07')).toMatchObject({ currentStreak: 3, longestStreak: 3 });
      expect(fetchRows).toHaveBeenCalledTimes(1);
    } finally {
      fetchRows.mockRestore();
    }
  });

  it('has an empty year for somebody who hasn’t written yet', async () => {
    const year = await yearOn('2026-03-07');
    expect(year).toMatchObject({
      totalWords: 0,
      activeDays: 0,
      longestStreak: 0,
      currentStreak: 0,
      availableYears: [2026],
    });
    expect(year.days.every(({ words, sessions }) => words === 0 && sessions === 0)).toBe(true);
  });
});
