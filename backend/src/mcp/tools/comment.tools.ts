/**
 * MCP Tools: Comments
 *
 * `list_comments` reads every comment thread on a document in full, and
 * `reply_to_comment` / `resolve_comment` change a thread the way the app's
 * comment popover does. The thread itself lives in the database; the comment
 * mark in the document only caches a preview, the message count and the
 * resolved flag, so each write also refreshes that cache (see
 * `comment-marks.ts`). Agents should never change comment state by editing
 * the mark attributes in document content.
 */
import { AddCommentMessageRequestSchema } from '../../schemas/comment.schemas';
import {
  commentService,
  type CommentMessageWithAuthor,
  type CommentThreadWithMessages,
} from '../../services/comment.service';
import { activityService } from '../../services/activity.service';
import { logger } from '../../services/logger.service';
import { rethrowDocumentReadError } from '../../services/yjs-worker.service';
import { openEditableDocument } from '../../services/yjs-document-access';
import type { DatabaseInstance } from '../../types/context';
import { registerTool } from '../mcp.handler';
import type { ActiveProjectContext, McpContext, McpToolResult } from '../mcp.types';
import { MCP_PERMISSIONS } from '../mcp-permissions';
import { IDEMPOTENT_WRITE_TOOL, READ_ONLY_TOOL, WRITE_TOOL } from '../tool-annotations';
import {
  commentPreview,
  findCommentAnchors,
  updateCommentMarks,
  type CommentAnchor,
} from './comment-marks';
import { parseProjectParam } from './search.tools';
import { getElements as runtimeGetElements } from './yjs-runtime';

const mcpCommentLog = logger.child('MCP-Comments');

const projectProperty = {
  type: 'string',
  description:
    'Project identifier in "username/slug" format. Use list_projects to discover projects.',
} as const;

function errorResult(message: string): McpToolResult {
  return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
}

function textResult(payload: Record<string, unknown>, summary?: string): McpToolResult {
  return {
    content: [{ type: 'text', text: summary ?? JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function stringArg(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  return typeof value === 'string' ? value.trim() : '';
}

/** The Yjs id of an element's prose document, as comment threads store it. */
function documentIdFor(project: ActiveProjectContext, elementId: string): string {
  return `${project.username}:${project.slug}:${elementId}`;
}

/** The element a thread's document belongs to, or null if it isn't this project's. */
function elementIdOf(project: ActiveProjectContext, documentId: string): string | null {
  const prefix = `${project.username}:${project.slug}:`;
  return documentId.startsWith(prefix) ? documentId.slice(prefix.length) : null;
}

function iso(ts: number | null | undefined): string | null {
  return ts ? new Date(ts).toISOString() : null;
}

function messageJson(message: CommentMessageWithAuthor) {
  return {
    messageId: message.id,
    authorName: message.authorName,
    authorUsername: message.authorUsername,
    text: message.text,
    createdAt: iso(message.createdAt),
    editedAt: iso(message.editedAt),
  };
}

function threadJson(thread: CommentThreadWithMessages, anchor: CommentAnchor | undefined) {
  return {
    threadId: thread.id,
    resolved: thread.resolved,
    resolvedAt: iso(thread.resolvedAt),
    authorName: thread.authorName,
    createdAt: iso(thread.createdAt),
    updatedAt: iso(thread.updatedAt),
    anchoredText: anchor?.text ?? null,
    messages: thread.messages.map(messageJson),
  };
}

/** A comment kept only in the mark (made offline, never sent to the server). */
function localThreadJson(threadId: string, anchor: CommentAnchor) {
  let messages: unknown[] = [];
  if (typeof anchor.attrs.messages === 'string') {
    try {
      const parsed: unknown = JSON.parse(anchor.attrs.messages);
      if (Array.isArray(parsed)) messages = parsed;
    } catch {
      // Unreadable cache: report the thread without messages.
    }
  }
  return {
    threadId,
    localOnly: true,
    resolved: anchor.attrs.resolved === true,
    authorName: typeof anchor.attrs.authorName === 'string' ? anchor.attrs.authorName : null,
    anchoredText: anchor.text,
    messages,
  };
}

const STATUSES = ['open', 'resolved', 'all'] as const;
type Status = (typeof STATUSES)[number];

function matchesStatus(resolved: boolean, status: Status): boolean {
  if (status === 'all') return true;
  return status === 'resolved' ? resolved : !resolved;
}

// ============================================
// list_comments tool
// ============================================

registerTool({
  tool: {
    name: 'list_comments',
    title: 'List Comments',
    annotations: READ_ONLY_TOOL,
    description: `List the comment threads on a document element, with the full text of every message and the text each comment is attached to.

Comment marks in get_document_content output only carry a cached preview of the latest message; use this tool to read the comments themselves. Use reply_to_comment and resolve_comment to answer or close a thread.`,
    inputSchema: {
      type: 'object',
      properties: {
        project: projectProperty,
        elementId: { type: 'string', description: 'The ID of the document element' },
        status: {
          type: 'string',
          enum: [...STATUSES],
          description: 'Which threads to return: "open", "resolved" or "all" (default "all").',
        },
      },
      required: ['project', 'elementId'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.READ_ELEMENTS],
  async execute(
    ctx: McpContext,
    db: DatabaseInstance,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.READ_ELEMENTS);
    if ('error' in result) return result.error;
    const project = result.project;

    const elementId = stringArg(args, 'elementId');
    if (!elementId) return errorResult('elementId is required');
    const statusArg = args.status ?? 'all';
    if (!STATUSES.includes(statusArg as Status)) {
      return errorResult('status must be "open", "resolved" or "all"');
    }
    const status = statusArg as Status;

    const elements = await runtimeGetElements(ctx, project.username, project.slug);
    const element = elements.find((e) => e.id === elementId);
    if (!element) return errorResult(`element "${elementId}" not found`);

    let anchors: Map<string, CommentAnchor>;
    try {
      const editable = await openEditableDocument(`${documentIdFor(project, elementId)}/`, {
        env: ctx.env,
        authToken: ctx.authToken,
      });
      anchors = findCommentAnchors(editable.doc.getXmlFragment('prosemirror'));
    } catch (err) {
      rethrowDocumentReadError(err);
      mcpCommentLog.error('Error reading document for comments', err);
      return errorResult('could not read the document');
    }

    const threads = await commentService.listByDocumentId(
      db,
      project.projectId,
      documentIdFor(project, elementId)
    );
    const stored = new Set(threads.map((t) => t.id));
    const listed: Record<string, unknown>[] = threads
      .filter((t) => matchesStatus(t.resolved, status))
      .map((t) => threadJson(t, anchors.get(t.id)));
    for (const [threadId, anchor] of anchors) {
      if (stored.has(threadId) || anchor.attrs.localOnly !== true) continue;
      if (matchesStatus(anchor.attrs.resolved === true, status)) {
        listed.push(localThreadJson(threadId, anchor));
      }
    }

    return textResult({
      elementId,
      elementName: element.name,
      status,
      threadCount: listed.length,
      threads: listed,
    });
  },
});

// ============================================
// Shared lookup for the write tools
// ============================================

interface ThreadTarget {
  project: ActiveProjectContext;
  threadId: string;
  elementId: string;
  documentId: string;
}

async function resolveThreadTarget(
  ctx: McpContext,
  db: DatabaseInstance,
  args: Record<string, unknown>
): Promise<ThreadTarget | { error: McpToolResult }> {
  const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.WRITE_ELEMENTS);
  if ('error' in result) return result;
  const project = result.project;

  const threadId = stringArg(args, 'threadId');
  if (!threadId) return { error: errorResult('threadId is required') };

  const thread = await commentService.findById(db, threadId);
  const elementId = thread ? elementIdOf(project, thread.documentId) : null;
  if (thread?.projectId !== project.projectId || !elementId) {
    return {
      error: errorResult(
        `comment thread "${threadId}" not found in this project. Use list_comments to find thread IDs; comments made offline (localOnly) can't be changed until the app syncs them.`
      ),
    };
  }
  return { project, threadId, elementId, documentId: thread.documentId };
}

/**
 * Refresh the cached attributes on the thread's comment mark. Best-effort:
 * the database already holds the change, and the app refreshes the cache
 * itself the next time someone opens the thread.
 */
async function refreshMark(
  ctx: McpContext,
  target: ThreadTarget,
  updates: Record<string, unknown>
): Promise<boolean> {
  try {
    const editable = await openEditableDocument(`${target.documentId}/`, {
      env: ctx.env,
      authToken: ctx.authToken,
    });
    const changed = updateCommentMarks(
      editable.doc,
      editable.doc.getXmlFragment('prosemirror'),
      target.threadId,
      updates
    );
    await editable.commit();
    return changed > 0;
  } catch (err) {
    mcpCommentLog.warn('Could not refresh comment mark', { error: String(err) });
    return false;
  }
}

// ============================================
// reply_to_comment tool
// ============================================

registerTool({
  tool: {
    name: 'reply_to_comment',
    title: 'Reply to Comment',
    annotations: WRITE_TOOL,
    description:
      'Add a reply to a comment thread, as the signed-in user. Use list_comments to find thread IDs.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectProperty,
        threadId: { type: 'string', description: 'The comment thread ID (from list_comments)' },
        text: { type: 'string', description: 'The reply, plain text, up to 5000 characters' },
      },
      required: ['project', 'threadId', 'text'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.WRITE_ELEMENTS],
  async execute(
    ctx: McpContext,
    db: DatabaseInstance,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const target = await resolveThreadTarget(ctx, db, args);
    if ('error' in target) return target.error;

    const parsed = AddCommentMessageRequestSchema.safeParse({ text: stringArg(args, 'text') });
    if (!parsed.success) return errorResult('text must be 1 to 5000 characters');
    const { text } = parsed.data;

    const message = await commentService.addMessage(db, {
      threadId: target.threadId,
      authorId: ctx.userId,
      text,
    });
    await activityService.record(db, {
      projectId: target.project.projectId,
      userId: ctx.userId,
      eventType: 'comment_reply_added',
      entityId: target.threadId,
      entityName: null,
      metadata: {
        documentId: target.documentId,
        messageId: message.id,
        preview: text.slice(0, 200),
        source: 'mcp',
      },
    });

    // The reply is stored; refreshing the mark cache is best-effort, so a
    // failure here must not report the reply as failed (a retry would post
    // it twice). The cache is taken from the stored thread, so concurrent
    // replies leave the latest message as the preview.
    let messageCount: number | null = null;
    let markUpdated = false;
    try {
      const thread = await commentService.getThread(db, target.threadId);
      const latest = thread?.messages.at(-1);
      if (thread && latest) {
        messageCount = thread.messages.length;
        markUpdated = await refreshMark(ctx, target, {
          messageCount,
          preview: commentPreview(latest.text),
        });
      }
    } catch (err) {
      mcpCommentLog.warn('Could not read the thread after a reply', { error: String(err) });
    }

    return textResult(
      {
        success: true,
        threadId: target.threadId,
        elementId: target.elementId,
        messageId: message.id,
        messageCount,
        markUpdated,
      },
      messageCount === null
        ? `Replied to comment thread ${target.threadId}.`
        : `Replied to comment thread ${target.threadId} (${messageCount} messages).`
    );
  },
});

// ============================================
// resolve_comment tool
// ============================================

registerTool({
  tool: {
    name: 'resolve_comment',
    title: 'Resolve Comment',
    annotations: IDEMPOTENT_WRITE_TOOL,
    description:
      'Mark a comment thread resolved, or reopen it with resolved: false. The thread and its highlight stay in the document, shown as resolved, as when resolving in the app. Use this rather than editing the resolved attribute of a comment mark in document content, which does not change the thread.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectProperty,
        threadId: { type: 'string', description: 'The comment thread ID (from list_comments)' },
        resolved: {
          type: 'boolean',
          description: 'true (default) to resolve the thread, false to reopen it',
        },
      },
      required: ['project', 'threadId'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.WRITE_ELEMENTS],
  async execute(
    ctx: McpContext,
    db: DatabaseInstance,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    if (args.resolved !== undefined && typeof args.resolved !== 'boolean') {
      return errorResult('resolved must be true or false');
    }
    const resolved = args.resolved !== false;

    const target = await resolveThreadTarget(ctx, db, args);
    if ('error' in target) return target.error;

    if (resolved) await commentService.resolve(db, target.threadId, ctx.userId);
    else await commentService.unresolve(db, target.threadId);
    // Cache the thread's state as stored now rather than this request's
    // value, so a resolve and a reopen racing each other leave the mark
    // matching the database.
    const stored = await commentService.findById(db, target.threadId).catch(() => undefined);
    const markUpdated = await refreshMark(ctx, target, {
      resolved: stored?.resolved ?? resolved,
    });

    return textResult(
      {
        success: true,
        threadId: target.threadId,
        elementId: target.elementId,
        resolved,
        markUpdated,
      },
      `${resolved ? 'Resolved' : 'Reopened'} comment thread ${target.threadId}.`
    );
  },
});
