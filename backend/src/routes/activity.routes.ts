/**
 * Activity Routes
 *
 * Read-only endpoints surfacing recent project activity events.
 *
 * Endpoints:
 *   GET /api/v1/activity/projects/:username/:slug
 *     -> Recent events scoped to a single project.
 *   GET /api/v1/activity/me
 *     -> Recent events across every project the user owns or collaborates on,
 *        used to populate the home dashboard "what's new" widget.
 *
 * Both endpoints return a page of events, newest first (`?limit=`, default 50,
 * max 100). `nextBefore` and `nextBeforeId` say where a full page ended, and
 * the next one begins there with `?before=<nextBefore>&beforeId=<nextBeforeId>`.
 * Events are enriched with the actor's username and (for the cross-project
 * variant) the project's display title so the frontend can render a
 * fully-formed feed without N+1 lookups.
 */

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { requireProjectReadAuth } from '../middleware/public-project-read';
import { projectService } from '../services/project.service';
import { collaborationService } from '../services/collaboration.service';
import { activityService, type FeedPage } from '../services/activity.service';
import { userService } from '../services/user.service';
import { UnauthorizedError, ForbiddenError, NotFoundError } from '../errors';
import { type AppContext, type DatabaseInstance } from '../types/context';
import type { ActivityEvent, ActivityEventType } from '../db/schema/activity-events';

const activityRoutes = new OpenAPIHono<AppContext>();

/** Events about comments, left out where the project's comments are hidden. */
const COMMENT_EVENT_TYPES: readonly ActivityEventType[] = [
  'comment_thread_created',
  'comment_reply_added',
];

/**
 * The events that readers of a public link see, apart from those about
 * comments. The others are for the people of the project: which files were
 * published, who was invited, joined or was removed, and the names that the
 * writer gave to snapshots. A new kind of event stays with them, too, until it
 * is added here.
 */
const PUBLIC_EVENT_TYPES: readonly ActivityEventType[] = [
  'document_edit',
  'element_created',
  'element_renamed',
  'element_deleted',
  'elements_reorganized',
  'element_tagged',
  'worldbuilding_updated',
  'relationship_created',
  'relationship_deleted',
];

activityRoutes.use('*', requireProjectReadAuth);

function parseLimit(raw: string | undefined): number {
  const n = raw ? Number.parseInt(raw, 10) : 50;
  if (!Number.isFinite(n) || n <= 0) return 50;
  return Math.min(n, 100);
}

/** The page that a request asks for. */
function feedPage(c: Context<AppContext>): FeedPage & { limit: number } {
  const limit = parseLimit(c.req.query('limit'));
  const createdAt = Number.parseInt(c.req.query('before') ?? '', 10);
  if (!Number.isFinite(createdAt) || createdAt <= 0) return { limit };
  return { limit, before: { createdAt, id: c.req.query('beforeId') } };
}

/** Where the next page begins, or nulls when there is none. */
function nextPage(
  events: ActivityEvent[],
  { limit }: { limit: number }
): { nextBefore: number | null; nextBeforeId: string | null } {
  const last = events.length === limit ? events.at(-1) : undefined;
  return { nextBefore: last?.createdAt ?? null, nextBeforeId: last?.id ?? null };
}

/** Batch-resolve userIds → usernames, ignoring null ids (e.g. MCP actors). */
async function resolveUsernames(
  db: DatabaseInstance,
  events: { userId: string | null }[]
): Promise<Map<string, string>> {
  const userIds = Array.from(
    new Set(events.map((e) => e.userId).filter((id): id is string => id != null))
  );
  const userMap = new Map<string, string>();
  await Promise.all(
    userIds.map(async (uid) => {
      const u = await userService.findById(db, uid).catch(() => null);
      if (u?.username) userMap.set(uid, u.username);
    })
  );
  return userMap;
}

activityRoutes.get('/projects/:username/:slug', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const publicRead = c.get('publicProjectRead');
  if (!user && !publicRead) throw new UnauthorizedError();

  const { username, slug } = c.req.param();
  const project = await projectService.findByUsernameAndSlug(db, username, slug);
  if (!project) throw new NotFoundError('Project not found');

  if (!publicRead && user && project.userId !== user.id) {
    const access = await collaborationService.checkAccess(db, project.id, user.id);
    if (!access.canRead) throw new ForbiddenError();
  }

  const page = feedPage(c);
  // A comment event carries a preview of the comment, so a public link's
  // readers see them only when the project shares its comments too
  const eventTypes = publicRead
    ? [...PUBLIC_EVENT_TYPES, ...(project.publicComments ? COMMENT_EVENT_TYPES : [])]
    : undefined;
  const events = await activityService.listForProject(db, project.id, { ...page, eventTypes });

  const userMap = await resolveUsernames(db, events);

  return c.json({
    events: events.map((e) => ({
      id: e.id,
      projectId: e.projectId,
      userId: e.userId,
      username: e.userId ? (userMap.get(e.userId) ?? null) : null,
      actorLabel: e.actorLabel ?? null,
      eventType: e.eventType,
      entityId: e.entityId,
      entityName: e.entityName,
      metadata: e.metadata,
      createdAt: e.createdAt,
    })),
    ...nextPage(events, page),
  });
});

activityRoutes.get('/me', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  if (!user) throw new UnauthorizedError();

  const page = feedPage(c);
  const found = await activityService.listForUser(db, user.id, page);
  const events = found.map(({ event }) => event);

  const userMap = await resolveUsernames(db, events);

  return c.json({
    events: found.map(({ event: e, project }) => ({
      id: e.id,
      projectId: e.projectId,
      projectSlug: project.slug,
      projectTitle: project.title,
      projectOwnerUsername: project.ownerUsername,
      userId: e.userId,
      username: e.userId ? (userMap.get(e.userId) ?? null) : null,
      actorLabel: e.actorLabel ?? null,
      eventType: e.eventType,
      entityId: e.entityId,
      entityName: e.entityName,
      metadata: e.metadata,
      createdAt: e.createdAt,
    })),
    ...nextPage(events, page),
  });
});

export default activityRoutes;
