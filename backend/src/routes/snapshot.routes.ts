import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { requireAuth } from '../middleware/auth';
import { projectService } from '../services/project.service';
import { userService } from '../services/user.service';
import {
  documentSnapshotService,
  type DocumentSnapshotSummary,
} from '../services/document-snapshot.service';
import { activityService } from '../services/activity.service';
import { UnauthorizedError, ForbiddenError, NotFoundError } from '../errors';
import { type AppContext } from '../types/context';
import {
  DocumentSnapshotSchema,
  CreateSnapshotRequestSchema,
  SnapshotWithContentSchema,
} from '../schemas/snapshot.schemas';
import {
  errorResponses,
  MessageResponseSchema,
  ProjectPathParamsSchema,
} from '../schemas/common.schemas';

const snapshotRoutes = new OpenAPIHono<AppContext>();

// Apply auth middleware to all snapshot routes
snapshotRoutes.use('*', requireAuth);

// Get snapshots route
const getSnapshotsRoute = createRoute({
  method: 'get',
  path: '/:username/:slug',
  tags: ['Snapshots'],
  operationId: 'listProjectSnapshots',
  request: {
    params: ProjectPathParamsSchema,
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: z.array(DocumentSnapshotSchema),
        },
      },
      description: 'List of snapshots',
    },
    ...errorResponses.authEntity('Project'),
  },
});

snapshotRoutes.openapi(getSnapshotsRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const contextUser = c.get('user');
  if (!contextUser) {
    throw new UnauthorizedError();
  }
  const userId = contextUser.id;

  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    throw new NotFoundError('Project not found');
  }

  if (project.userId !== userId) {
    throw new ForbiddenError();
  }

  const snapshots = await documentSnapshotService.findByProjectId(db, project.id);

  return c.json(
    snapshots.map((s) => ({
      ...s,
      createdAt: new Date(s.createdAt).toISOString(),
    })),
    200
  );
});

// Get single snapshot route
const getSnapshotRoute = createRoute({
  method: 'get',
  path: '/:username/:slug/:snapshotId',
  tags: ['Snapshots'],
  operationId: 'getProjectSnapshot',
  request: {
    params: ProjectPathParamsSchema.extend({
      snapshotId: z.string().openapi({ description: 'Snapshot ID' }),
    }),
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: SnapshotWithContentSchema,
        },
      },
      description: 'Snapshot details with document state',
    },
    ...errorResponses.authEntity('Project or snapshot'),
  },
});

snapshotRoutes.openapi(getSnapshotRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const snapshotId = c.req.param('snapshotId');
  const contextUser = c.get('user');
  if (!contextUser) {
    throw new UnauthorizedError();
  }
  const userId = contextUser.id;

  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    throw new NotFoundError('Project not found');
  }

  if (project.userId !== userId) {
    throw new ForbiddenError();
  }

  const snapshot = await documentSnapshotService.findById(db, snapshotId);

  if (!snapshot || snapshot.projectId !== project.id) {
    throw new NotFoundError('Snapshot not found');
  }

  const response = {
    ...snapshot,
    createdAt: new Date(snapshot.createdAt).toISOString(),
    xmlContent: snapshot.xmlContent,
    worldbuildingData: snapshot.worldbuildingData,
  };

  return c.json(response, 200);
});

/** A stored snapshot as the API describes it, without its content. */
function toDocumentSnapshot(snapshot: DocumentSnapshotSummary) {
  return {
    id: snapshot.id,
    documentId: snapshot.documentId,
    name: snapshot.name,
    description: snapshot.description,
    wordCount: snapshot.wordCount,
    metadata: snapshot.metadata,
    createdAt: new Date(snapshot.createdAt).toISOString(),
  };
}

// Create snapshot route
const createSnapshotRoute = createRoute({
  method: 'post',
  path: '/:username/:slug',
  tags: ['Snapshots'],
  operationId: 'createProjectSnapshot',
  request: {
    params: ProjectPathParamsSchema,
    body: {
      content: {
        'application/json': {
          schema: CreateSnapshotRequestSchema,
        },
      },
    },
  },
  responses: {
    201: {
      content: {
        'application/json': {
          schema: DocumentSnapshotSchema,
        },
      },
      description: 'Snapshot created successfully',
    },
    ...errorResponses.badRequest,
    ...errorResponses.authEntity('Project'),
  },
});

snapshotRoutes.openapi(createSnapshotRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const contextUser = c.get('user');
  if (!contextUser) {
    throw new UnauthorizedError();
  }
  const userId = contextUser.id;
  const body = await c.req.json();
  const data = CreateSnapshotRequestSchema.parse(body);

  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    throw new NotFoundError('Project not found');
  }

  if (project.userId !== userId) {
    throw new ForbiddenError();
  }

  const user = await userService.findById(db, userId);
  if (!user) {
    throw new NotFoundError('User not found');
  }

  const createdAt = data.createdAt === undefined ? undefined : Date.parse(data.createdAt);
  const known =
    createdAt === undefined
      ? undefined
      : await documentSnapshotService.findSame(db, {
          projectId: project.id,
          documentId: data.documentId,
          userId: user.id,
          name: data.name,
          createdAt,
        });
  if (known) return c.json(toDocumentSnapshot(known), 201);

  const snapshot = await documentSnapshotService.create(db, {
    documentId: data.documentId,
    projectId: project.id,
    userId: user.id,
    name: data.name,
    description: data.description,
    xmlContent: data.xmlContent,
    worldbuildingData: data.worldbuildingData,
    wordCount: data.wordCount,
    metadata: data.metadata,
    createdAt,
  });

  await activityService.record(db, {
    projectId: project.id,
    userId: user.id,
    eventType: 'snapshot_created',
    entityId: snapshot.id,
    entityName: snapshot.name,
    metadata: {
      documentId: snapshot.documentId,
      wordCount: snapshot.wordCount ?? null,
    },
  });

  return c.json(toDocumentSnapshot(snapshot), 201);
});

// Delete snapshot route
const deleteSnapshotRoute = createRoute({
  method: 'delete',
  path: '/:username/:slug/:snapshotId',
  tags: ['Snapshots'],
  operationId: 'deleteProjectSnapshot',
  request: {
    params: ProjectPathParamsSchema.extend({
      snapshotId: z.string().openapi({ description: 'Snapshot ID' }),
    }),
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: MessageResponseSchema,
        },
      },
      description: 'Snapshot deleted successfully',
    },
    ...errorResponses.authEntity('Project or snapshot'),
  },
});

snapshotRoutes.openapi(deleteSnapshotRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const snapshotId = c.req.param('snapshotId');
  const contextUser = c.get('user');
  if (!contextUser) {
    throw new UnauthorizedError();
  }
  const userId = contextUser.id;

  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    throw new NotFoundError('Project not found');
  }

  if (project.userId !== userId) {
    throw new ForbiddenError();
  }

  const snapshot = await documentSnapshotService.findById(db, snapshotId);

  if (!snapshot || snapshot.projectId !== project.id) {
    throw new NotFoundError('Snapshot not found');
  }

  await documentSnapshotService.delete(db, snapshotId);

  return c.json({ message: 'Snapshot deleted successfully' }, 200);
});

// Restore snapshot route
const RestoreResponseSchema = z
  .object({
    message: z
      .string()
      .openapi({ example: 'Snapshot can be restored', description: 'Status message' }),
    snapshotId: z.string().openapi({ example: 'snap-123', description: 'Snapshot ID' }),
  })
  .openapi('RestoreResponse');

const restoreSnapshotRoute = createRoute({
  method: 'post',
  path: '/:username/:slug/:snapshotId/restore',
  tags: ['Snapshots'],
  operationId: 'restoreProjectSnapshot',
  request: {
    params: ProjectPathParamsSchema.extend({
      snapshotId: z.string().openapi({ description: 'Snapshot ID' }),
    }),
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: RestoreResponseSchema,
        },
      },
      description: 'Snapshot restored successfully',
    },
    ...errorResponses.authEntity('Project or snapshot'),
  },
});

snapshotRoutes.openapi(restoreSnapshotRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const snapshotId = c.req.param('snapshotId');
  const contextUser = c.get('user');
  if (!contextUser) {
    throw new UnauthorizedError();
  }
  const userId = contextUser.id;

  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    throw new NotFoundError('Project not found');
  }

  if (project.userId !== userId) {
    throw new ForbiddenError();
  }

  const snapshot = await documentSnapshotService.findById(db, snapshotId);

  if (!snapshot || snapshot.projectId !== project.id) {
    throw new NotFoundError('Snapshot not found');
  }

  return c.json({ message: 'Snapshot can be restored', snapshotId: snapshot.id }, 200);
});

// Preview snapshot route
const previewSnapshotRoute = createRoute({
  method: 'get',
  path: '/:username/:slug/:snapshotId/preview',
  tags: ['Snapshots'],
  operationId: 'previewProjectSnapshot',
  request: {
    params: ProjectPathParamsSchema.extend({
      snapshotId: z.string().openapi({ description: 'Snapshot ID' }),
    }),
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: SnapshotWithContentSchema,
        },
      },
      description: 'Snapshot preview',
    },
    ...errorResponses.authEntity('Project or snapshot'),
  },
});

snapshotRoutes.openapi(previewSnapshotRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const snapshotId = c.req.param('snapshotId');
  const contextUser = c.get('user');
  if (!contextUser) {
    throw new UnauthorizedError();
  }
  const userId = contextUser.id;

  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    throw new NotFoundError('Project not found');
  }

  if (project.userId !== userId) {
    throw new ForbiddenError();
  }

  const snapshot = await documentSnapshotService.findById(db, snapshotId);

  if (!snapshot || snapshot.projectId !== project.id) {
    throw new NotFoundError('Snapshot not found');
  }

  const response = {
    ...snapshot,
    createdAt: new Date(snapshot.createdAt).toISOString(),
    xmlContent: snapshot.xmlContent,
    worldbuildingData: snapshot.worldbuildingData,
  };

  return c.json(response, 200);
});

export default snapshotRoutes;
