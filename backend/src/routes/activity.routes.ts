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
 * Both endpoints support cursor pagination via `?before=<ms-timestamp>` and
 * a `?limit=` (default 50, max 100). Events are returned newest-first and
 * are enriched with the actor's username and (for the cross-project
 * variant) the project's display title so the frontend can render a
 * fully-formed feed without N+1 lookups.
 */

import { OpenAPIHono } from '@hono/zod-openapi';
import { requireProjectReadAuth } from '../middleware/public-project-read';
import { projectService } from '../services/project.service';
import { collaborationService } from '../services/collaboration.service';
import { activityService } from '../services/activity.service';
import { userService } from '../services/user.service';
import { UnauthorizedError, ForbiddenError, NotFoundError } from '../errors';
import { type AppContext, type DatabaseInstance } from '../types/context';
import type { ActivityEventType } from '../db/schema/activity-events';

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

function parseBefore(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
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

  const limit = parseLimit(c.req.query('limit'));
  const before = parseBefore(c.req.query('before'));
  // A comment event carries a preview of the comment, so a public link's
  // readers see them only when the project shares its comments too
  const eventTypes = publicRead
    ? [...PUBLIC_EVENT_TYPES, ...(project.publicComments ? COMMENT_EVENT_TYPES : [])]
    : undefined;
  const events = await activityService.listForProject(db, project.id, limit, before, eventTypes);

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
    nextBefore: events.length === limit ? events.at(-1)!.createdAt : null,
  });
});

activityRoutes.get('/me', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  if (!user) throw new UnauthorizedError();

  const [owned, collaborated] = await Promise.all([
    projectService.findByUserId(db, user.id),
    collaborationService.getCollaboratedProjects(db, user.id),
  ]);
  const projectInfo = new Map<
    string,
    { id: string; slug: string; title: string; ownerUsername: string }
  >();
  for (const p of owned) {
    if (!projectInfo.has(p.id)) {
      projectInfo.set(p.id, {
        id: p.id,
        slug: p.slug,
        title: p.title,
        ownerUsername: p.username,
      });
    }
  }
  for (const p of collaborated) {
    if (!projectInfo.has(p.projectId)) {
      projectInfo.set(p.projectId, {
        id: p.projectId,
        slug: p.projectSlug,
        title: p.projectTitle,
        ownerUsername: p.ownerUsername,
      });
    }
  }
  const projectIds = Array.from(projectInfo.keys());

  const limit = parseLimit(c.req.query('limit'));
  const before = parseBefore(c.req.query('before'));
  const events = await activityService.listForProjects(db, projectIds, limit, before);

  const userMap = await resolveUsernames(db, events);

  return c.json({
    events: events.map((e) => {
      const proj = projectInfo.get(e.projectId);
      return {
        id: e.id,
        projectId: e.projectId,
        projectSlug: proj?.slug ?? null,
        projectTitle: proj?.title ?? null,
        projectOwnerUsername: proj?.ownerUsername ?? null,
        userId: e.userId,
        username: e.userId ? (userMap.get(e.userId) ?? null) : null,
        actorLabel: e.actorLabel ?? null,
        eventType: e.eventType,
        entityId: e.entityId,
        entityName: e.entityName,
        metadata: e.metadata,
        createdAt: e.createdAt,
      };
    }),
    nextBefore: events.length === limit ? events.at(-1)!.createdAt : null,
  });
});

export default activityRoutes;
