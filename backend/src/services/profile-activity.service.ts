/**
 * Builds the GitHub-style "contribution grid" data for a user's profile:
 * one entry per calendar day of a year with the words they wrote that day
 * (positive deltas only, summed across every project they touched).
 *
 * Days are bucketed in the *viewer's* timezone when one is supplied, so a
 * late-night session lands on the day the writer experienced rather than
 * the UTC day. Falls back to UTC for unknown/absent zones.
 */
import type { DatabaseInstance } from '../types/context';
import { addDays, DAY_MS, dayIn, daysOfYear, yearOf } from '../utils/calendar-days';
import { writingSessionService } from './writing-session.service';

export interface ActivityDay {
  /** ISO date YYYY-MM-DD in the requested timezone. */
  day: string;
  words: number;
  /** How often they sat down to write (see {@link SESSION_PAUSE_MS}). */
  sessions: number;
}

export interface ActivityYear {
  year: number;
  timeZone: string;
  days: ActivityDay[];
  totalWords: number;
  activeDays: number;
  /** The most days in a row that reach into `year`, all of them counted. */
  longestStreak: number;
  /** Streak ending today (or yesterday, if today has no words yet), regardless of `year`. */
  currentStreak: number;
  /** Years from the first one with writing through today, newest first. Always includes `year`. */
  availableYears: number[];
}

/**
 * Words that come after a longer pause than this begin a new session. One
 * session makes many rows: writing is recorded about every quarter of an hour,
 * and in every document by itself.
 */
const SESSION_PAUSE_MS = 30 * 60 * 1000;

/** What somebody wrote on the days of a year. Days without words are left out. */
type WrittenDays = Map<string, { words: number; sessions: number }>;

/**
 * The days on which somebody has written. A year is fetched when it is first
 * asked for, so a streak is followed across New Year as far as it goes, and a
 * look at one year fetches no others.
 */
class WritingDays {
  private readonly years = new Map<number, Promise<WrittenDays>>();

  constructor(private readonly fetchYear: (year: number) => Promise<WrittenDays>) {}

  of(year: number): Promise<WrittenDays> {
    const known = this.years.get(year);
    if (known) return known;
    const days = this.fetchYear(year);
    this.years.set(year, days);
    return days;
  }

  /** How many days in a row have words: `day` itself and those before or after it. */
  async inARow(day: string, direction: 'before' | 'after'): Promise<number> {
    const year = yearOf(day);
    const written = await this.of(year);
    let count = 0;
    let next = day;
    while (written.has(next)) {
      count += 1;
      next = addDays(next, direction === 'after' ? 1 : -1);
    }
    return yearOf(next) === year ? count : count + (await this.inARow(next, direction));
  }

  /** The longest streak with a day in `year`. It can begin before the year and end after it. */
  async longestIn(year: number): Promise<number> {
    const written = await this.of(year);
    const firstDays = Array.from(written.keys()).filter((day) => !written.has(addDays(day, -1)));
    const streaks = await Promise.all(
      firstDays.map(async (day) => {
        const before = await this.inARow(addDays(day, -1), 'before');
        return before + (await this.inARow(day, 'after'));
      })
    );
    return Math.max(0, ...streaks);
  }

  /** The streak up to `today`, or up to yesterday while nothing has been written today. */
  async upTo(today: string): Promise<number> {
    return (
      (await this.inARow(today, 'before')) || (await this.inARow(addDays(today, -1), 'before'))
    );
  }
}

class ProfileActivityService {
  async yearForUser(
    db: DatabaseInstance,
    userId: string,
    year: number,
    timeZone = 'UTC',
    now = Date.now()
  ): Promise<ActivityYear> {
    const dayOf = dayIn(timeZone);
    const today = dayOf(now);
    const writing = new WritingDays((wanted) => this.daysWritten(db, userId, wanted, dayOf));

    const [written, longestStreak, currentStreak, range] = await Promise.all([
      writing.of(year),
      writing.longestIn(year),
      writing.upTo(today),
      writingSessionService.firstPositiveSessionForUser(db, userId),
    ]);

    const days: ActivityDay[] = daysOfYear(year).map((day) => ({
      day,
      words: 0,
      sessions: 0,
      ...written.get(day),
    }));

    // Contiguous run from the first year with any writing up to today, so
    // the picker has no gaps; the requested year is always present.
    const currentYear = yearOf(today);
    const years = new Set<number>([year, currentYear]);
    if (range) {
      for (let y = yearOf(dayOf(range.firstMs)); y <= currentYear; y++) years.add(y);
    }

    return {
      year,
      timeZone,
      days,
      totalWords: days.reduce((acc, d) => acc + d.words, 0),
      activeDays: written.size,
      longestStreak,
      currentStreak,
      availableYears: Array.from(years).sort((a, b) => b - a),
    };
  }

  /** What somebody wrote on each day of `year`, and how often they sat down to it. */
  private async daysWritten(
    db: DatabaseInstance,
    userId: string,
    year: number,
    dayOf: (ms: number) => string
  ): Promise<WrittenDays> {
    // A day more on either side, so that no zone drops sessions at the year
    // boundary; the year of the day trims it back.
    const rows = await writingSessionService.positiveSessionsForUserBetween(
      db,
      userId,
      Date.UTC(year, 0, 1) - DAY_MS,
      Date.UTC(year + 1, 0, 1) + DAY_MS
    );

    const written: WrittenDays = new Map();
    let lastEnd = 0;
    for (const r of rows.toSorted((a, b) => a.sessionEnd - b.sessionEnd)) {
      const isNewSession = r.sessionStart - lastEnd > SESSION_PAUSE_MS;
      lastEnd = r.sessionEnd;
      const day = dayOf(r.sessionEnd);
      if (yearOf(day) !== year) continue;
      const known = written.get(day) ?? { words: 0, sessions: 0 };
      written.set(day, {
        words: known.words + r.wordsDelta,
        // One that lasts past midnight counts for both days.
        sessions: known.sessions + (isNewSession || known.sessions === 0 ? 1 : 0),
      });
    }
    return written;
  }
}

export const profileActivityService = new ProfileActivityService();
