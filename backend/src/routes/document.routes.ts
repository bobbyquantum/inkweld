import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { projectService } from '../services/project.service';
import { readElements } from '../services/yjs-document-access';
import { collaborationService } from '../services/collaboration.service';
import { getProjectDocumentRevisions } from '../services/document-revision.service';
import { requireAuth } from '../middleware/auth';
import { logger } from '../services/logger.service';
import { type AppContext } from '../types/context';
import { ProjectPathParamsSchema } from '../schemas/common.schemas';
import { documentRuntime } from '../utils/document-runtime';

/** Escape user-controlled values to prevent reflected XSS */
export const escapeHtml = (str: string) =>
  str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const documentLog = logger.child('Documents');
const documentRoutes = new OpenAPIHono<AppContext>();

// Apply auth middleware to all document routes
documentRoutes.use('*', requireAuth);

// Schemas
const DocumentSchema = z
  .object({
    id: z.string().openapi({ example: 'doc-123', description: 'Document ID' }),
    name: z.string().openapi({ example: 'Chapter 1', description: 'Document name' }),
    type: z.string().openapi({ example: 'ITEM', description: 'Document type' }),
    createdAt: z
      .string()
      .optional()
      .openapi({ example: '2023-01-01T00:00:00.000Z', description: 'Creation timestamp' }),
    updatedAt: z
      .string()
      .optional()
      .openapi({ example: '2023-01-01T00:00:00.000Z', description: 'Last update timestamp' }),
  })
  .openapi('Document');

const ErrorSchema = z
  .object({
    error: z.string().openapi({ example: 'An error occurred', description: 'Error message' }),
  })
  .openapi('DocumentError');

// List all documents in a project
const listDocsRoute = createRoute({
  method: 'get',
  path: '/:username/:slug/docs',
  operationId: 'listProjectDocuments',
  tags: ['Documents'],
  request: {
    params: ProjectPathParamsSchema,
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: z.array(DocumentSchema),
        },
      },
      description: 'List of documents',
    },
    401: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Not authenticated',
    },
    404: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Project not found',
    },
    403: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Unauthorized access',
    },
    500: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Internal server error',
    },
  },
});

documentRoutes.openapi(listDocsRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');

  // Verify project exists
  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    return c.json({ error: 'Project not found' }, 404);
  }

  // Check access - owner or collaborator (user is guaranteed by requireAuth middleware)
  const user = c.get('user');
  if (user && project.userId !== user.id) {
    // Not the owner, check if they're a collaborator
    const access = await collaborationService.checkAccess(db, project.id, user.id);
    if (!access.canRead) {
      documentLog.warn(
        `User ${user.username} attempted to access documents in project ${username}/${slug}`
      );
      return c.json({ error: 'Unauthorized' }, 403);
    }
  }

  // Get elements from Yjs document and filter for items (documents)
  try {
    const elements = await readElements(username, slug, documentRuntime(c));
    const documents = elements.filter((e) => e.type === 'ITEM');
    return c.json(documents, 200);
  } catch (error) {
    documentLog.error('Error fetching documents', error);
    return c.json({ error: 'Failed to fetch documents' }, 500);
  }
});

// Get per-document revision manifest for bulk sync
const syncManifestRoute = createRoute({
  method: 'get',
  path: '/:username/:slug/docs/sync-manifest',
  operationId: 'getProjectDocumentSyncManifest',
  tags: ['Documents'],
  description:
    'Revision tokens for every document in a project: the element tree, the ' +
    'chapters and the worldbuilding entries, those in the Trash too. A client ' +
    'that already synced a revision can skip that document instead of opening ' +
    'a WebSocket for it.',
  request: {
    params: ProjectPathParamsSchema,
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: z.object({
            documents: z.array(
              z.object({
                documentId: z.string(),
                revision: z.string().nullable(),
                unknown: z.boolean().optional(),
              })
            ),
            unsaved: z.array(z.string()).optional().openapi({
              description:
                "Documents whose latest changes are only in the server's memory, because writing them failed",
            }),
          }),
        },
      },
      description: 'Per-document revision tokens',
    },
    401: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Not authenticated',
    },
    403: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Unauthorized access',
    },
    404: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Project not found',
    },
    500: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Internal server error',
    },
  },
});

documentRoutes.openapi(syncManifestRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');

  const project = await projectService.findByUsernameAndSlug(db, username, slug);
  if (!project) {
    return c.json({ error: 'Project not found' }, 404);
  }

  const user = c.get('user');
  if (user && project.userId !== user.id) {
    const access = await collaborationService.checkAccess(db, project.id, user.id);
    if (!access.canRead) {
      documentLog.warn(
        `User ${user.username} attempted to read the sync manifest for ${username}/${slug}`
      );
      return c.json({ error: 'Unauthorized' }, 403);
    }
  }

  // Forward the caller's Authorization header so the Cloudflare DO HTTP API can
  // verify it. On Bun/Node this header is unused by the manifest computation.
  const authHeader = c.req.header('Authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : '';

  try {
    const manifest = await getProjectDocumentRevisions(username, slug, c.env as never, token);
    return c.json(manifest, 200);
  } catch (error) {
    documentLog.error('Error building document sync manifest', error);
    return c.json({ error: 'Failed to build sync manifest' }, 500);
  }
});

// Get document metadata
const getDocRoute = createRoute({
  method: 'get',
  path: '/:username/:slug/docs/:docId',
  operationId: 'getProjectDocument',
  tags: ['Documents'],
  request: {
    params: ProjectPathParamsSchema.extend({
      docId: z.string().openapi({ example: 'doc-123', description: 'Document ID' }),
    }),
  },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: DocumentSchema,
        },
      },
      description: 'Document metadata',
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
      description: 'Document not found',
    },
    500: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Internal server error',
    },
  },
});

documentRoutes.openapi(getDocRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const docId = c.req.param('docId');
  const userId = c.get('user')?.id;

  // Verify project exists
  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    return c.json({ error: 'Project not found' }, 404);
  }

  // Check access - owner or collaborator with read access
  const access = await collaborationService.checkAccess(db, project.id, userId);
  if (!access.canRead) {
    return c.json({ error: 'Access denied' }, 403);
  }

  // Look up the document element from Yjs
  try {
    const elements = await readElements(username, slug, documentRuntime(c));
    const document = elements.find((e) => e.id === docId && e.type === 'ITEM');

    if (!document) {
      documentLog.warn(`Document ${docId} not found in project ${username}/${slug}`);
      return c.json({ error: 'Document not found' }, 404);
    }

    return c.json(document, 200);
  } catch (error) {
    documentLog.error('Error fetching document', error);
    return c.json({ error: 'Failed to fetch document' }, 500);
  }
});

// Render document as HTML
const renderHtmlRoute = createRoute({
  method: 'get',
  path: '/:username/:slug/docs/:docId/html',
  tags: ['Documents'],
  operationId: 'renderDocumentAsHtml',
  request: {
    params: ProjectPathParamsSchema.extend({
      docId: z.string().openapi({ description: 'Document ID' }),
    }),
  },
  responses: {
    200: {
      content: {
        'text/html': {
          schema: {
            type: 'string',
          },
        },
      },
      description: 'Rendered HTML content',
    },
    401: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Not authenticated',
    },
    404: {
      content: {
        'application/json': {
          schema: ErrorSchema,
        },
      },
      description: 'Document not found',
    },
  },
});

documentRoutes.openapi(renderHtmlRoute, async (c) => {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const docId = c.req.param('docId');
  const userId = c.get('user')?.id;

  // Verify project exists
  const project = await projectService.findByUsernameAndSlug(db, username, slug);

  if (!project) {
    return c.json({ error: 'Project not found' }, 404);
  }

  // Check access - owner or collaborator with read access
  const access = await collaborationService.checkAccess(db, project.id, userId);
  if (!access.canRead) {
    return c.json({ error: 'Access denied' }, 403);
  }

  const safeDocId = escapeHtml(docId);
  const safeUsername = escapeHtml(username);
  const safeSlug = escapeHtml(slug);

  // Placeholder HTML rendering
  // Full implementation would load from LevelDB and render ProseMirror content
  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Document</title>
  <style>
    body { font-family: sans-serif; max-width: 800px; margin: 40px auto; padding: 0 20px; }
    h1 { color: #333; }
  </style>
</head>
<body>
  <h1>Document: ${safeDocId}</h1>
  <p>HTML rendering not yet implemented in Hono backend.</p>
  <p>Project: ${safeUsername}/${safeSlug}</p>
</body>
</html>
`;

  return c.html(html);
});

export default documentRoutes;
