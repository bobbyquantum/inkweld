import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { bodyLimit } from 'hono/body-limit';
import {
  MAX_IMAGE_UPLOAD_BYTES,
  MULTIPART_OVERHEAD_BYTES,
  rejectEmptyUpload,
  requireUploadedFile,
} from '../utils/upload';
import { requireAuth } from '../middleware/auth';
import { requireProjectReadAuth } from '../middleware/public-project-read';
import { imageService } from '../services/image.service';
import { getStorageService } from '../services/storage.service';
import { quotaService } from '../services/quota.service';
import { quotaStorageContext, storedProjectFileSize } from '../utils/quota-context';
import { projectService } from '../services/project.service';
import { collaborationService } from '../services/collaboration.service';
import { UnauthorizedError, ForbiddenError, NotFoundError, BadRequestError } from '../errors';
import { type AppContext } from '../types/context';
import { ProjectPathParamsSchema, QuotaExceededSchema } from '../schemas/common.schemas';

const imageRoutes = new OpenAPIHono<AppContext>();

// Reject empty cover uploads (400) and oversized ones (413) before parseBody() buffers them;
// imageService.validateImage re-checks the decoded image afterwards.
imageRoutes.use(
  '/:username/:slug/cover',
  rejectEmptyUpload,
  bodyLimit({ maxSize: MAX_IMAGE_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES })
);

// Only verified public projects allow anonymous covers; writes remain authenticated.
imageRoutes.use('/:username/:slug/cover', (c, next) => {
  const method = c.req.method;
  if (method === 'GET') return requireProjectReadAuth(c, next);
  if (method === 'POST' || method === 'DELETE') {
    return requireAuth(c, next);
  }
  return next();
});

// Schemas
const MessageSchema = z
  .object({
    message: z.string().openapi({ example: 'Success', description: 'Success message' }),
  })
  .openapi('ImageMessage');

const ErrorSchema = z
  .object({
    message: z.string().openapi({ example: 'Error occurred', description: 'Error message' }),
  })
  .openapi('ImageError');

// Upload project cover image route
const uploadCoverRoute = createRoute({
  method: 'post',
  path: '/:username/:slug/cover',
  operationId: 'uploadProjectCover',
  tags: ['Images'],
  request: {
    params: ProjectPathParamsSchema,
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: MessageSchema,
        },
      },
      description: 'Cover image uploaded successfully',
    },
    400: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Invalid file or no file uploaded',
    },
    401: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Not authenticated',
    },
    403: {
      content: {
        'application/json': {
          schema: z.union([ErrorSchema, QuotaExceededSchema]),
        },
      },
      description: 'Access denied, or sync capacity exceeded (QUOTA_EXCEEDED)',
    },
    404: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Project not found',
    },
  },
});

imageRoutes.openapi(uploadCoverRoute, async (c) => {
  const db = c.get('db');
  const storage = getStorageService(c.get('storage'));
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const userId = c.get('user')?.id;

  if (!userId) {
    throw new UnauthorizedError('Not authenticated');
  }

  // Get the uploaded file
  const body = await c.req.parseBody();
  const file = requireUploadedFile(c, body['cover'], 'No file uploaded');

  // Verify project ownership
  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    throw new NotFoundError('Project not found');
  }

  if (project.userId !== userId) {
    throw new ForbiddenError('Access denied');
  }

  // Read file buffer
  const buffer = Buffer.from(await file.arrayBuffer());

  // Validate image
  const validation = await imageService.validateImage(buffer);
  if (!validation.valid) {
    throw new BadRequestError(validation.error || 'Invalid image');
  }

  // Process image
  const processedImage = await imageService.processCoverImage(buffer);

  // Generate unique cover filename
  const coverFilename = `cover-${Date.now()}.jpg`;

  // Sync capacity: a cover replaces the previous one, so only the growth counts.
  const previousCoverBytes = project.coverImage
    ? await storedProjectFileSize(storage, username, slug, project.coverImage)
    : 0;
  await quotaService.assertCanStore(
    db,
    project.userId,
    processedImage.byteLength,
    'media_upload',
    quotaStorageContext(c),
    previousCoverBytes
  );

  /** Remove a cover that no project points at; it may be gone already. */
  const discard = (filename: string) =>
    storage.deleteProjectFile(username, slug, filename).catch(() => undefined);

  // Save image to storage (R2 or filesystem). The previous cover goes last, so
  // that a failure on the way leaves the project with it.
  await storage.saveProjectFile(username, slug, coverFilename, processedImage, 'image/jpeg');
  try {
    await projectService.update(db, project.id, { coverImage: coverFilename });
  } catch (error) {
    await discard(coverFilename);
    throw error;
  }
  if (project.coverImage && project.coverImage !== coverFilename) {
    await discard(project.coverImage);
  }

  return c.json({ message: 'Cover image uploaded successfully', coverImage: coverFilename });
});

// Get project cover image route
const getCoverRoute = createRoute({
  method: 'get',
  path: '/:username/:slug/cover',
  operationId: 'getProjectCover',
  tags: ['Images'],
  request: {
    params: ProjectPathParamsSchema,
  },
  responses: {
    200: {
      content: {
        'image/jpeg': {
          schema: {
            type: 'string',
            format: 'binary',
          },
        },
      },
      description: 'Cover image',
    },
    404: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Cover image not found',
    },
  },
});

imageRoutes.openapi(getCoverRoute, async (c) => {
  const db = c.get('db');
  const storage = getStorageService(c.get('storage'));
  const username = c.req.param('username');
  const slug = c.req.param('slug');

  // Look up the actual cover filename from the project record
  const project = await projectService.findByUsernameAndSlug(db, username, slug);
  if (!project) {
    throw new NotFoundError('Cover image not found');
  }

  // The middleware admits anonymous reads of public projects only; for a
  // private project it just proves the caller is signed in, so check they
  // own or collaborate on it. A 404 (not 403) keeps the project's existence
  // private too.
  if (!c.get('publicProjectRead')) {
    const access = await collaborationService.checkAccess(db, project.id, c.get('user')?.id);
    if (!access.canRead) {
      throw new NotFoundError('Cover image not found');
    }
  }

  const coverFilename = project.coverImage;
  if (!coverFilename) {
    throw new NotFoundError('Cover image not found');
  }

  const exists = await storage.projectFileExists(username, slug, coverFilename);

  if (!exists) {
    throw new NotFoundError('Cover image not found');
  }

  const data = await storage.readProjectFile(username, slug, coverFilename);
  if (!data) {
    throw new NotFoundError('Cover image not found');
  }

  const uint8Array = new Uint8Array(data);

  return c.body(uint8Array, 200, {
    'Content-Type': 'image/jpeg',
    'Content-Length': uint8Array.length.toString(),
    // The next cover of the project has the same address
    'Cache-Control': c.get('publicProjectRead') ? 'no-store' : 'private, no-cache',
  });
});

// Delete project cover image route
const deleteCoverRoute = createRoute({
  method: 'delete',
  path: '/:username/:slug/cover',
  operationId: 'deleteProjectCover',
  tags: ['Images'],
  request: {
    params: ProjectPathParamsSchema,
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: MessageSchema,
        },
      },
      description: 'Cover image deleted successfully',
    },
    401: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Not authenticated',
    },
    403: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Access denied',
    },
    404: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Project not found',
    },
  },
});

imageRoutes.openapi(deleteCoverRoute, async (c) => {
  const db = c.get('db');
  const storage = getStorageService(c.get('storage'));
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const userId = c.get('user')?.id;

  if (!userId) {
    throw new UnauthorizedError('Not authenticated');
  }

  // Verify project ownership
  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    throw new NotFoundError('Project not found');
  }

  if (project.userId !== userId) {
    throw new ForbiddenError('Access denied');
  }

  const coverFilename = project.coverImage;
  if (!coverFilename) {
    throw new NotFoundError('Cover image not found');
  }

  const coverBytes = await storedProjectFileSize(storage, username, slug, coverFilename);

  if (coverBytes > 0) {
    await storage.deleteProjectFile(username, slug, coverFilename);
    await quotaService.recordDeletion(db, project.userId, coverBytes);
  }

  // Update project to clear coverImage field
  await projectService.update(db, project.id, { coverImage: null });

  return c.json({ message: 'Cover image deleted successfully' });
});

export default imageRoutes;
