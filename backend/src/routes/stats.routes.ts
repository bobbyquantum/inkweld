/**
 * Stats Routes
 *
 * Read-only endpoints surfacing per-project and cross-project writing
 * statistics derived from the `writing_sessions` table.
 *
 * Endpoints:
 *   GET /api/v1/stats/projects/:username/:slug
 *     -> Per-project summary: totals, daily series, contributor breakdown.
 *   GET /api/v1/stats/me
 *     -> What the authenticated user has written themselves, in all projects.
 *
 * The window is controlled by `?days=N` (default 30, max 365), today included.
 * A day begins at midnight in the time zone of `?tz=Area/City`, as on the
 * profile's activity grid. Without it, as older versions of the app ask, days
 * are those of UTC. The answer names the zone.
 */

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { requireAuth } from '../middleware/auth';
import { projectService } from '../services/project.service';
import { collaborationService } from '../services/collaboration.service';
import { type LastDays, writingSessionService } from '../services/writing-session.service';
import { userService } from '../services/user.service';
import { UnauthorizedError, ForbiddenError, NotFoundError } from '../errors';
import { type AppContext } from '../types/context';
import { isValidTimeZone } from '../utils/calendar-days';

const statsRoutes = new OpenAPIHono<AppContext>();

statsRoutes.use('*', requireAuth);

/** Parse and clamp the `?days=` query param. */
function parseDays(raw: string | undefined): number {
  const n = raw ? Number.parseInt(raw, 10) : 30;
  if (!Number.isFinite(n) || n <= 0) return 30;
  return Math.min(n, 365);
}

/** The days that a request asks for. */
function lastDays(c: Context<AppContext>): LastDays {
  const tz = c.req.query('tz');
  return {
    count: parseDays(c.req.query('days')),
    timeZone: isValidTimeZone(tz) ? tz : 'UTC',
  };
}

statsRoutes.get('/projects/:username/:slug', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  if (!user) throw new UnauthorizedError();

  const { username, slug } = c.req.param();
  const project = await projectService.findByUsernameAndSlug(db, username, slug);
  if (!project) throw new NotFoundError('Project not found');

  if (project.userId !== user.id) {
    const access = await collaborationService.checkAccess(db, project.id, user.id);
    if (!access.canRead) throw new ForbiddenError();
  }

  const days = lastDays(c);
  const { totalWords, daily, contributors } = await writingSessionService.writtenInProject(
    db,
    project.id,
    days
  );

  // Resolve contributor usernames for display. Best-effort — unknown users
  // simply fall through with their id as the label.
  const userIds = contributors.map((c) => c.userId);
  const userMap = new Map<string, string>();
  await Promise.all(
    userIds.map(async (uid) => {
      const u = await userService.findById(db, uid).catch(() => null);
      if (u?.username) userMap.set(uid, u.username);
    })
  );

  return c.json({
    projectId: project.id,
    windowDays: days.count,
    timeZone: days.timeZone,
    totalWords,
    daily,
    contributors: contributors.map((c) => ({
      userId: c.userId,
      username: userMap.get(c.userId) ?? null,
      words: c.words,
    })),
  });
});

statsRoutes.get('/me', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  if (!user) throw new UnauthorizedError();

  const days = lastDays(c);
  const written = await writingSessionService.writtenByUser(db, user.id, days);

  return c.json({ windowDays: days.count, timeZone: days.timeZone, ...written });
});

export default statsRoutes;
