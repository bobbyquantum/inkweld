import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { projectService } from '../services/project.service';
import { userService } from '../services/user.service';
import { collaborationService } from '../services/collaboration.service';
import {
  moveProjectData,
  removeProjectData,
  sharesProjectDirectory,
} from '../services/project-data.service';
import { getProjectStorageSize } from '../services/storage-size.service';
import { quotaService } from '../services/quota.service';
import { quotaStorageContext } from '../utils/quota-context';
import { logger } from '../services/logger.service';
import { revokeCollaboratorSockets } from '../utils/collaborator-revocation';
import { PUBLIC_VIEWER_ID } from '../utils/yjs-document-utils';
import { requireProjectReadAuth } from '../middleware/public-project-read';
import {
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  InternalError,
  SlugTakenError,
} from '../errors';
import type { AppContext, DatabaseInstance } from '../types/context';
import {
  ProjectSchema,
  CreateProjectRequestSchema,
  UpdateProjectRequestSchema,
  ProjectRenameRedirectSchema,
  CheckTombstonesRequestSchema,
  CheckTombstonesResponseSchema,
} from '../schemas/project.schemas';
import {
  errorResponse,
  errorResponses,
  MessageResponseSchema,
  ProjectPathParamsSchema,
} from '../schemas/common.schemas';

const projectRoutes = new OpenAPIHono<AppContext>();
const projectLog = logger.child('Projects');

// Apply auth middleware to all routes
projectRoutes.use('*', requireProjectReadAuth);

// Get all projects route
const listProjectsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Projects'],
  operationId: 'listUserProjects',
  responses: {
    200: {
      content: {
        'application/json': {
          schema: z.array(ProjectSchema),
        },
      },
      description: 'List of user projects',
    },
    ...errorResponses.notAuthenticated,
  },
});

projectRoutes.openapi(listProjectsRoute, async (c) => {
  const db = c.get('db');
  const contextUser = c.get('user');
  if (!contextUser) {
    throw new UnauthorizedError('Not authenticated');
  }
  const userId = contextUser.id;

  const projects = await projectService.findByUserId(db, userId);

  return c.json(
    projects.map((p) => ({
      id: p.id,
      version: p.version,
      slug: p.slug,
      title: p.title,
      description: p.description,
      username: p.username,
      coverImage: p.coverImage ?? null,
      minClientVersion: p.minClientVersion ?? null,
      isPublic: p.isPublic,
      publicComments: p.publicComments,
      publicActivity: p.publicActivity,
      createdDate: new Date(p.createdDate).toISOString(),
      updatedDate: new Date(p.updatedDate).toISOString(),
    })),
    200
  );
});

// Get single project route
const getProjectRoute = createRoute({
  method: 'get',
  path: '/:username/:slug',
  tags: ['Projects'],
  operationId: 'getProject',
  request: {
    params: ProjectPathParamsSchema,
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: ProjectSchema,
        },
      },
      description: 'Project details',
    },
    301: {
      content: {
        'application/json': {
          schema: ProjectRenameRedirectSchema,
        },
      },
      description: 'Project was renamed - client should update local storage and redirect',
    },
    ...errorResponses.authEntity('Project'),
  },
});

projectRoutes.openapi(getProjectRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const contextUser = c.get('user');
  if (!contextUser && !c.get('publicProjectRead')) {
    throw new UnauthorizedError('Not authenticated');
  }
  const userId = contextUser?.id;

  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    // Check if this slug was renamed
    const alias = await projectService.findSlugAlias(db, username, slug);
    if (alias) {
      return c.json(
        {
          renamed: true as const,
          oldSlug: slug,
          newSlug: alias.newSlug,
          username,
          renamedAt: new Date(alias.renamedAt).toISOString(),
        },
        301
      );
    }
    throw new NotFoundError('Project not found');
  }

  // Get access level for the user
  const access = c.get('publicProjectRead')
    ? {
        isOwner: false,
        isCollaborator: false,
        role: null,
        canRead: true,
        canWrite: false,
        canAdmin: false,
      }
    : await collaborationService.checkAccess(db, project.id, userId);

  // Check if user has read access
  if (!access.canRead) {
    throw new ForbiddenError('Access denied');
  }

  return c.json(
    {
      id: project.id,
      version: project.version,
      slug: project.slug,
      title: project.title,
      description: project.description,
      username: project.username,
      coverImage: project.coverImage ?? null,
      minClientVersion: project.minClientVersion ?? null,
      isPublic: project.isPublic,
      publicComments: project.publicComments,
      publicActivity: project.publicActivity,
      createdDate: new Date(project.createdDate).toISOString(),
      updatedDate: new Date(project.updatedDate).toISOString(),
      access: {
        isOwner: access.isOwner,
        canRead: access.canRead,
        canWrite: access.canWrite,
        canAdmin: access.canAdmin,
        role: access.role,
      },
    },
    200
  );
});

// Create project route
const createProjectRoute = createRoute({
  method: 'post',
  path: '/',
  tags: ['Projects'],
  operationId: 'createProject',
  request: {
    body: {
      content: {
        'application/json': {
          schema: CreateProjectRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      content: {
        'application/json': {
          schema: ProjectSchema,
        },
      },
      description: 'Project created',
    },
    400: errorResponse('Invalid input or project already exists'),
    ...errorResponses.notAuthenticated,
    404: errorResponse('User not found'),
    ...errorResponses.quotaExceeded,
  },
});

projectRoutes.openapi(createProjectRoute, async (c) => {
  const db = c.get('db');
  const body = await c.req.json();
  const { slug, title, description } = CreateProjectRequestSchema.parse(body);
  const contextUser = c.get('user');
  if (!contextUser) {
    throw new UnauthorizedError('Not authenticated');
  }
  const userId = contextUser.id;

  const user = await userService.findById(db, userId);
  if (!user?.username) {
    throw new NotFoundError('User not found');
  }

  const existing = await projectService.findByUsernameAndSlug(db, user.username, slug);

  // The new project's data is wiped below, so it must not share its directory
  // with another account's project.
  if (existing || (await sharesProjectDirectory(c, userId, user.username, slug))) {
    throw new SlugTakenError();
  }

  // Sync-capacity check. A new project starts empty but its container counts
  // against the owner, so an account already at (or over) its allowance cannot
  // open more. Yjs editing of existing projects is deliberately never blocked.
  await quotaService.assertCanCreateProject(db, user, quotaStorageContext(c));

  const project = await projectService.create(db, {
    slug,
    title,
    description,
    userId,
  });

  // A new project starts empty. Data can be left under a free slug: on
  // Workers, a rename made before renames moved the Durable Object left the
  // old object populated, and older deletes removed only the row. A project
  // created there would open with those documents and files. This runs after
  // the insert because the Durable Object only lets the project's owner wipe
  // it, and so that a second create of the same slug fails on the unique
  // index before it can wipe the first one's data. If the wipe fails the
  // create fails too: an error is better than a project that opens with an
  // earlier project's documents.
  try {
    await removeProjectData(c, user.username, slug);
  } catch (error) {
    projectLog.error(`Could not clear old data for new project ${user.username}/${slug}`, error);
    await projectService.discardCreated(db, project.id);
    throw new InternalError('Failed to create project');
  }

  // Remove any tombstone for this slug (user is recreating a project). Only
  // now, so a failed create leaves the earlier project's deletion on record.
  await projectService.removeTombstone(db, userId, slug);

  return c.json(
    {
      id: project.id,
      version: project.version,
      slug: project.slug,
      title: project.title,
      description: project.description,
      username: user.username,
      coverImage: project.coverImage ?? null,
      minClientVersion: project.minClientVersion ?? null,
      isPublic: project.isPublic,
      publicComments: project.publicComments,
      publicActivity: project.publicActivity,
      createdDate: new Date(project.createdDate).toISOString(),
      updatedDate: new Date(project.updatedDate).toISOString(),
      // Creator is always the owner with full access
      access: {
        isOwner: true,
        canRead: true,
        canWrite: true,
        canAdmin: true,
        role: null,
      },
    },
    201
  );
});

// Update project route
const updateProjectRoute = createRoute({
  method: 'put',
  path: '/:username/:slug',
  tags: ['Projects'],
  operationId: 'updateProject',
  request: {
    params: ProjectPathParamsSchema,
    body: {
      content: {
        'application/json': {
          schema: UpdateProjectRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: ProjectSchema,
        },
      },
      description: 'Project updated',
    },
    ...errorResponses.authEntity('Project'),
  },
});

/** Give a project its new slug, and save its updates in the database. */
async function renameProject(
  c: Context<AppContext>,
  project: { id: string; userId: string; username: string; slug: string },
  newSlug: string,
  saveUpdates: () => Promise<void>
): Promise<void> {
  const { userId, username } = project;
  // Check if new slug already exists for this user
  const existing = await projectService.findByUsernameAndSlug(c.get('db'), username, newSlug);
  if (existing || (await sharesProjectDirectory(c, userId, username, newSlug))) {
    throw new SlugTakenError();
  }

  // Documents and files are stored under the slug, so they move first and
  // the database is updated last; a failure leaves the project unrenamed.
  try {
    await moveProjectData(c, project, newSlug, saveUpdates);
  } catch (error) {
    if (error instanceof SlugTakenError || error instanceof NotFoundError) throw error;
    throw new InternalError('Failed to rename project');
  }
}

/** Lead the slug that a project had, and the ones before it, to its new one. */
async function linkOldSlug(
  db: DatabaseInstance,
  project: { userId: string; slug: string },
  newSlug: string
): Promise<void> {
  try {
    await projectService.createSlugAlias(db, project.userId, project.slug, newSlug);
    await projectService.updateAliasChain(db, project.userId, project.slug, newSlug);
  } catch (error) {
    // The project has its new slug by now, so its files must not move back
    projectLog.error(`No link leads from ${project.slug} to ${newSlug}`, error);
  }
}

projectRoutes.openapi(updateProjectRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const contextUser = c.get('user');
  if (!contextUser) {
    throw new UnauthorizedError('Not authenticated');
  }
  const userId = contextUser.id;
  const body = await c.req.json();
  const updates = UpdateProjectRequestSchema.parse(body);

  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    throw new NotFoundError('Project not found');
  }

  // Get access level for the user
  const access = await collaborationService.checkAccess(db, project.id, userId);

  // Check if user has admin access (required for project updates)
  if (!access.canAdmin) {
    throw new ForbiddenError('Access denied');
  }
  const changesPublicSharing =
    updates.isPublic !== undefined ||
    updates.publicComments !== undefined ||
    updates.publicActivity !== undefined;
  if (changesPublicSharing && !access.isOwner) {
    throw new ForbiddenError('Only the project owner can change public sharing');
  }

  const newSlug = updates.slug && updates.slug !== slug ? updates.slug : null;
  const saveUpdates = async () => {
    await projectService.update(db, project.id, updates);
    if (newSlug) await linkOldSlug(db, project, newSlug);
    if (project.isPublic && updates.isPublic === false) {
      await revokeCollaboratorSockets(c, username, slug, PUBLIC_VIEWER_ID, 'removed');
    }
  };

  if (newSlug) {
    const { id, userId: ownerId } = project;
    await renameProject(c, { id, userId: ownerId, username, slug }, newSlug, saveUpdates);
  } else {
    await saveUpdates();
  }

  const updated = await projectService.findById(db, project.id);
  if (!updated) {
    throw new InternalError('Failed to update project');
  }

  return c.json(
    {
      id: updated.id,
      version: updated.version,
      slug: updated.slug,
      title: updated.title,
      description: updated.description,
      username: project.username,
      coverImage: updated.coverImage ?? null,
      minClientVersion: updated.minClientVersion ?? null,
      isPublic: updated.isPublic,
      publicComments: updated.publicComments,
      publicActivity: updated.publicActivity,
      createdDate: new Date(updated.createdDate).toISOString(),
      updatedDate: new Date(updated.updatedDate).toISOString(),
      access: {
        isOwner: access.isOwner,
        canRead: access.canRead,
        canWrite: access.canWrite,
        canAdmin: access.canAdmin,
        role: access.role,
      },
    },
    200
  );
});

// Delete project route
const deleteProjectRoute = createRoute({
  method: 'delete',
  path: '/:username/:slug',
  tags: ['Projects'],
  operationId: 'deleteProject',
  request: {
    params: ProjectPathParamsSchema,
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: MessageResponseSchema,
        },
      },
      description: 'Project deleted',
    },
    ...errorResponses.authEntity('Project'),
  },
});

projectRoutes.openapi(deleteProjectRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const contextUser = c.get('user');
  if (!contextUser) {
    throw new UnauthorizedError('Not authenticated');
  }
  const userId = contextUser.id;

  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    throw new NotFoundError('Project not found');
  }

  if (project.userId !== userId) {
    throw new ForbiddenError('Access denied');
  }

  // Remove the project's content before its DB row. Previously only the row
  // went: Yjs documents, media, covers and published files stayed on disk /
  // in R2 / in the Durable Object, and creating a project with the same slug
  // adopted them all.
  // Measure first so the owner's sync capacity is credited with exactly what
  // the deletion frees. A failed measurement must not block the deletion; the
  // next reconcile corrects the counter.
  const ctx = quotaStorageContext(c);
  const freedBytes = await getProjectStorageSize(username, slug, ctx.r2, ctx.env, ctx.authToken)
    .then((size) => size.dataBytes + size.mediaBytes)
    .catch(() => 0);

  await removeProjectData(c, username, slug, { skipUnstorableFiles: true });

  await projectService.delete(db, project.id, project.userId, project.slug);
  await quotaService.recordDeletion(db, project.userId, freedBytes);

  return c.json({ message: 'Project deleted successfully' }, 200);
});

// Project storage size route
const getStorageSizeRoute = createRoute({
  method: 'get',
  path: '/:username/:slug/storage-size',
  tags: ['Projects'],
  operationId: 'getProjectStorageSize',
  summary: 'Get approximate project storage size',
  description:
    'Returns the approximate server-side storage used by a project, split into ' +
    'document/data bytes and media bytes.',
  request: {
    params: ProjectPathParamsSchema,
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: z
            .object({
              dataBytes: z
                .number()
                .openapi({ description: 'Approximate Yjs document/data size in bytes' }),
              mediaBytes: z.number().openapi({ description: 'Approximate media size in bytes' }),
              totalBytes: z.number().openapi({ description: 'dataBytes + mediaBytes' }),
            })
            .openapi('ProjectStorageSize'),
        },
      },
      description: 'Project storage size',
    },
    ...errorResponses.authEntity('Project'),
  },
});

projectRoutes.openapi(getStorageSizeRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const contextUser = c.get('user');
  if (!contextUser) {
    throw new UnauthorizedError('Not authenticated');
  }

  const project = await projectService.findByUsernameAndSlug(db, username, slug);
  if (!project) {
    throw new NotFoundError('Project not found');
  }

  const access = await collaborationService.checkAccess(db, project.id, contextUser.id);
  if (!access.canRead) {
    throw new ForbiddenError('Access denied');
  }

  // Forward the caller's Authorization header so the Cloudflare DO HTTP API can
  // verify it. On Bun/Node this header is unused by the size computation.
  const authHeader = c.req.header('Authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : '';

  const size = await getProjectStorageSize(username, slug, c.get('storage'), c.env as never, token);
  return c.json(
    {
      dataBytes: size.dataBytes,
      mediaBytes: size.mediaBytes,
      totalBytes: size.dataBytes + size.mediaBytes,
    },
    200
  );
});

// Check tombstones route - for sync to detect deleted projects
const checkTombstonesRoute = createRoute({
  method: 'post',
  path: '/tombstones/check',
  tags: ['Projects'],
  operationId: 'checkTombstones',
  description:
    'Check if any of the given projects have been deleted. Accepts project keys in username/slug format. Used by clients to detect when local copies should be purged.',
  request: {
    body: {
      content: {
        'application/json': {
          schema: CheckTombstonesRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: CheckTombstonesResponseSchema,
        },
      },
      description: 'List of tombstones for deleted projects',
    },
    ...errorResponses.notAuthenticated,
  },
});

projectRoutes.openapi(checkTombstonesRoute, async (c) => {
  const db = c.get('db');
  const contextUser = c.get('user');
  if (!contextUser) {
    throw new UnauthorizedError('Not authenticated');
  }

  const { projectKeys } = c.req.valid('json');

  const tombstones = await projectService.findTombstonesByProjectKeys(
    db,
    projectKeys,
    contextUser.id
  );

  return c.json(
    {
      tombstones: tombstones.map((t) => ({
        username: t.username,
        slug: t.slug,
        deletedAt: new Date(t.deletedAt).toISOString(),
      })),
    },
    200
  );
});

export default projectRoutes;
