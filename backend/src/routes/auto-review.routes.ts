/**
 * Auto-review routes — server-side document linting via Yjs mark insertion.
 *
 * These endpoints load the Yjs document, run the OpenAI-compatible LLM
 * on each paragraph, and surgically apply `auto_review` marks back onto
 * the Y.XmlText nodes. Changes sync to all connected clients via the
 * existing Yjs update listener.
 */

import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { projectService } from '../services/project.service';
import { collaborationService } from '../services/collaboration.service';
import { autoReviewService } from '../services/auto-review.service';
import { autoReviewRejectionService } from '../services/auto-review-rejection.service';
import { openAILintService } from '../services/openai-lint.service';
import { requireAuth } from '../middleware/auth';
import { userRateLimit } from '../middleware/rate-limit';
import { requireAiEnabled } from '../utils/ai-kill-switch';
import { documentRuntime } from '../utils/document-runtime';
import { logger } from '../services/logger.service';
import { type AppContext } from '../types/context';
import { ProjectPathParamsSchema } from '../schemas/common.schemas';
import { NotFoundError, ForbiddenError } from '../errors';

const lintReviewLog = logger.child('AutoReview');

/**
 * Note for later reviews what became of a suggestion. The document has
 * changed by then, so the writer must not read that nothing was done when
 * this fails.
 */
async function remember(note: () => Promise<unknown>): Promise<void> {
  try {
    await note();
  } catch (error: unknown) {
    lintReviewLog.error('Error updating the rejected suggestions', error);
  }
}

const lintReviewRoutes = new OpenAPIHono<AppContext>();

lintReviewRoutes.use('*', requireAuth);

// Only `review` calls the AI provider; accepting/rejecting/clearing marks
// edits the document locally and stays available with the kill switch on.
lintReviewRoutes.use('/:username/:slug/docs/:docId/auto-review/review', requireAiEnabled);
// A review sends a whole document to a paid model: cap it per account.
lintReviewRoutes.use(
  '/:username/:slug/docs/:docId/auto-review/review',
  userRateLimit('ai-review', 60 * 60 * 1000, 60)
);

/**
 * Resolve the project from the URL path params and enforce write access for
 * the authenticated user. Throws the domain errors (`NotFoundError` /
 * `ForbiddenError`) that the error-handler middleware maps to 404/403 — the
 * pattern the other route files use — so handlers keep the typed responses
 * that `OpenAPIHono.openapi()` requires (a prepared plain `Response` is not
 * assignable to `RouteConfigToTypedResponse`). Extracted to remove the
 * repeated lookup+auth boilerplate that SonarCloud flagged as copy-paste
 * across the review/accept/reject/clear/delete handlers.
 */
async function loadProjectContext(c: Context<AppContext>, requireWrite = true) {
  const db = c.get('db');
  const username = c.req.param('username');
  const slug = c.req.param('slug');
  const docId = c.req.param('docId');
  // Every route binds these params; the check narrows `string | undefined`.
  if (!username || !slug || !docId) {
    throw new NotFoundError('Project not found');
  }

  const project = await projectService.findByUsernameAndSlug(db, username, slug);
  if (!project) {
    throw new NotFoundError('Project not found');
  }

  // Every caller needs at least read access; mutating callers need write.
  // Previously the whole check sat behind `requireWrite`, so the read-only
  // rejection-count endpoint answered for any project id.
  const user = c.get('user');
  if (user && project.userId !== user.id) {
    const access = await collaborationService.checkAccess(db, project.id, user.id);
    if (!access.canRead) {
      throw new NotFoundError('Project not found');
    }
    if (requireWrite && !access.canWrite) {
      throw new ForbiddenError();
    }
  }

  return { project, db, username, slug, docId, runtime: documentRuntime(c) };
}

// Schemas

const ReviewRequestSchema = z
  .object({
    style: z.string().default('general').openapi({
      example: 'academic',
      description: 'The writing style to check against',
    }),
    level: z
      .enum(['low', 'medium', 'high'])
      .default('medium')
      .openapi({ example: 'medium', description: 'Level of linting strictness' }),
  })
  .openapi('AutoReviewRequest');

const SuggestionSchema = z
  .object({
    id: z.string().openapi({ example: '0-5-abc123', description: 'Unique suggestion ID' }),
    message: z
      .string()
      .openapi({ example: 'Consider using active voice', description: 'Explanation' }),
    suggestion: z
      .string()
      .openapi({ example: 'The cat sat', description: 'Suggested replacement' }),
    category: z.string().openapi({ example: 'grammar', description: 'Error category' }),
    severity: z
      .enum(['error', 'warning', 'suggestion'])
      .openapi({ example: 'suggestion', description: 'Severity level' }),
    paragraphStart: z.number().openapi({ description: 'Start offset in paragraph' }),
    paragraphEnd: z.number().openapi({ description: 'End offset in paragraph' }),
    originalText: z.string().openapi({ description: 'Original text with the issue' }),
  })
  .openapi('AutoReviewSuggestion');

const ReviewResponseSchema = z
  .object({
    suggestions: z.array(SuggestionSchema).openapi({ description: 'Lint suggestions' }),
    clearedMarks: z.number().openapi({ description: 'Number of existing marks that were cleared' }),
  })
  .openapi('AutoReviewResponse');

const SimpleResultSchema = z
  .object({
    success: z.boolean().openapi({ description: 'Whether the operation succeeded' }),
  })
  .openapi('AutoReviewResult');

const ErrorSchema = z
  .object({
    error: z.string().openapi({ example: 'An error occurred', description: 'Error message' }),
  })
  .openapi('AutoReviewError');

const DocParamsSchema = ProjectPathParamsSchema.extend({
  docId: z.string().openapi({ description: 'Document element ID' }),
});

// POST /:username/:slug/docs/:docId/auto-review/review — run a auto-review
const reviewRoute = createRoute({
  method: 'post',
  path: '/:username/:slug/docs/:docId/auto-review/review',
  operationId: 'reviewDocumentAutoReview',
  tags: ['Auto-Review'],
  request: {
    params: DocParamsSchema,
    body: {
      content: {
        'application/json': {
          schema: ReviewRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: ReviewResponseSchema } },
      description: 'Auto-review results',
    },
    401: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Not authenticated',
    },
    403: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'No write access, or AI is disabled on this server (AI kill switch is on)',
    },
    404: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Project not found',
    },
    503: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'AI auto-review not configured',
    },
  },
});

lintReviewRoutes.openapi(reviewRoute, async (c) => {
  const { db, username, slug, docId, runtime } = await loadProjectContext(c);

  if (!(await openAILintService.isAiEnabled(db))) {
    return c.json(
      { error: 'AI auto-review is not configured. Set an OpenAI-compatible API key.' },
      503
    );
  }

  try {
    const body = await c.req.json();
    const { style, level } = ReviewRequestSchema.parse(body);
    const documentId = `${username}:${slug}:${docId}/`;

    const result = await autoReviewService.reviewDocument(db, documentId, style, level, runtime);
    return c.json(result, 200);
  } catch (error: unknown) {
    lintReviewLog.error('Error in review endpoint', error);
    const msg = error instanceof Error ? error.message : 'Unknown error';
    return c.json({ error: msg }, 503);
  }
});

// POST /:username/:slug/docs/:docId/auto-review/accept — accept a suggestion
const acceptRoute = createRoute({
  method: 'post',
  path: '/:username/:slug/docs/:docId/auto-review/accept',
  operationId: 'acceptAutoReviewSuggestion',
  tags: ['Auto-Review'],
  request: {
    params: DocParamsSchema,
    body: {
      content: {
        'application/json': {
          schema: z.object({
            suggestionId: z.string().openapi({ description: 'Suggestion ID to accept' }),
            replacement: z.string().min(1).openapi({
              description: "Replacement text. A remark has none, so it can't be accepted",
            }),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: SimpleResultSchema } },
      description: 'Suggestion accepted',
    },
    401: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Not authenticated',
    },
    403: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'No write access',
    },
    404: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Suggestion not found',
    },
    409: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'The marked text has changed since the review; it was left as it is',
    },
    500: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Internal server error',
    },
  },
});

lintReviewRoutes.openapi(acceptRoute, async (c) => {
  const { db, project, username, slug, docId, runtime } = await loadProjectContext(c);

  try {
    const body = await c.req.json();
    const { suggestionId, replacement } = body as {
      suggestionId: string;
      replacement: string;
    };
    const documentId = `${username}:${slug}:${docId}/`;

    // Read mark info before accepting (the mark is removed on accept).
    const info = await autoReviewService.getSuggestionInfo(documentId, suggestionId, runtime);

    const outcome = await autoReviewService.acceptSuggestion(
      documentId,
      suggestionId,
      replacement,
      runtime
    );
    if (outcome === 'missing') {
      return c.json({ error: 'Suggestion not found' }, 404);
    }
    if (outcome === 'changed') {
      return c.json({ error: 'The marked text has changed since the review' }, 409);
    }
    if (info) {
      // Delete matching rejections since the issue is now resolved.
      await remember(() =>
        autoReviewRejectionService.deleteMatchingRejections(
          db,
          project.id,
          docId,
          info.originalText
        )
      );
    }
    return c.json({ success: true }, 200);
  } catch (error: unknown) {
    lintReviewLog.error('Error accepting suggestion', error);
    return c.json({ error: 'Failed to accept suggestion' }, 500);
  }
});

// POST /:username/:slug/docs/:docId/auto-review/reject — reject a suggestion
const rejectRoute = createRoute({
  method: 'post',
  path: '/:username/:slug/docs/:docId/auto-review/reject',
  operationId: 'rejectAutoReviewSuggestion',
  tags: ['Auto-Review'],
  request: {
    params: DocParamsSchema,
    body: {
      content: {
        'application/json': {
          schema: z.object({
            suggestionId: z.string().openapi({ description: 'Suggestion ID to reject' }),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      content: { 'application/json': { schema: SimpleResultSchema } },
      description: 'Suggestion rejected',
    },
    401: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Not authenticated',
    },
    403: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'No write access',
    },
    404: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Suggestion not found',
    },
    500: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Internal server error',
    },
  },
});

lintReviewRoutes.openapi(rejectRoute, async (c) => {
  const { db, project, username, slug, docId, runtime } = await loadProjectContext(c);

  try {
    const body = await c.req.json();
    const { suggestionId } = body as { suggestionId: string };
    const documentId = `${username}:${slug}:${docId}/`;

    // Read mark info before rejecting (the mark is removed on reject).
    const info = await autoReviewService.getSuggestionInfo(documentId, suggestionId, runtime);

    const success = await autoReviewService.rejectSuggestion(documentId, suggestionId, runtime);
    if (!success) {
      return c.json({ error: 'Suggestion not found' }, 404);
    }
    if (info) {
      // Store the rejection so the LLM doesn't repeat this suggestion.
      const user = c.get('user');
      await remember(() =>
        autoReviewRejectionService.addRejection(db, {
          projectId: project.id,
          documentId,
          elementId: docId,
          rejection: {
            originalText: info.originalText,
            suggestionText: info.suggestion,
            category: info.category,
            message: info.message,
          },
          userId: user?.id ?? '',
        })
      );
    }
    return c.json({ success: true }, 200);
  } catch (error: unknown) {
    lintReviewLog.error('Error rejecting suggestion', error);
    return c.json({ error: 'Failed to reject suggestion' }, 500);
  }
});

// POST /:username/:slug/docs/:docId/auto-review/clear — clear all auto-review marks
const clearRoute = createRoute({
  method: 'post',
  path: '/:username/:slug/docs/:docId/auto-review/clear',
  operationId: 'clearAutoReviewMarks',
  tags: ['Auto-Review'],
  request: {
    params: DocParamsSchema,
  },
  responses: {
    200: {
      content: { 'application/json': { schema: SimpleResultSchema } },
      description: 'Marks cleared',
    },
    401: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Not authenticated',
    },
    403: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'No write access',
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

lintReviewRoutes.openapi(clearRoute, async (c) => {
  const { username, slug, docId, runtime } = await loadProjectContext(c);

  try {
    const documentId = `${username}:${slug}:${docId}/`;
    await autoReviewService.clearAllMarks(documentId, runtime);
    return c.json({ success: true }, 200);
  } catch (error: unknown) {
    lintReviewLog.error('Error clearing marks', error);
    return c.json({ error: 'Failed to clear marks' }, 500);
  }
});

// GET /:username/:slug/docs/:docId/auto-review/rejections — get rejection count
const rejectionsRoute = createRoute({
  method: 'get',
  path: '/:username/:slug/docs/:docId/auto-review/rejections',
  operationId: 'getAutoReviewRejections',
  tags: ['Auto-Review'],
  request: { params: DocParamsSchema },
  responses: {
    200: {
      content: {
        'application/json': {
          schema: z.object({
            count: z.number().openapi({ description: 'Number of rejected suggestions' }),
          }),
        },
      },
      description: 'Rejection count',
    },
    401: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Not authenticated',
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

lintReviewRoutes.openapi(rejectionsRoute, async (c) => {
  const { db, project, docId } = await loadProjectContext(c, false);

  try {
    const count = await autoReviewRejectionService.countRejections(db, project.id, docId);
    return c.json({ count }, 200);
  } catch (error: unknown) {
    lintReviewLog.error('Error fetching rejection count', error);
    return c.json({ error: 'Failed to fetch rejections' }, 500);
  }
});

// DELETE /:username/:slug/docs/:docId/auto-review/rejections — reset rejections
const deleteRejectionsRoute = createRoute({
  method: 'delete',
  path: '/:username/:slug/docs/:docId/auto-review/rejections',
  operationId: 'deleteAutoReviewRejections',
  tags: ['Auto-Review'],
  request: { params: DocParamsSchema },
  responses: {
    200: {
      content: { 'application/json': { schema: SimpleResultSchema } },
      description: 'Rejections cleared',
    },
    401: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'Not authenticated',
    },
    403: {
      content: { 'application/json': { schema: ErrorSchema } },
      description: 'No write access',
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

lintReviewRoutes.openapi(deleteRejectionsRoute, async (c) => {
  const { db, project, docId } = await loadProjectContext(c);

  try {
    await autoReviewRejectionService.deleteAllRejections(db, project.id, docId);
    return c.json({ success: true }, 200);
  } catch (error: unknown) {
    lintReviewLog.error('Error deleting rejections', error);
    return c.json({ error: 'Failed to delete rejections' }, 500);
  }
});

export default lintReviewRoutes;
