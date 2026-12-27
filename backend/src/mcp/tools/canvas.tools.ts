/**
 * MCP Tools: Canvas contents
 *
 * `get_canvas` reads a canvas element and `edit_canvas` changes it. Canvases
 * live in the `canvases` map of the project's elements document, one entry per
 * object, so an edit here merges with anyone drawing at the same time and shows
 * up in open canvas tabs like another collaborator's.
 *
 * What the tools accept and return is shared with the browser's WebMCP tools
 * in `@inkweld/canvas`; this file only does the storage. Runtime-aware through
 * `openEditableDocument`.
 */
import {
  canvasMetadataKey,
  describeCanvas,
  describeCanvasEdit,
  EDIT_CANVAS_DESCRIPTION,
  EDIT_CANVAS_PROPERTIES,
  GET_CANVAS_DESCRIPTION,
  GET_CANVAS_PROPERTIES,
  planCanvasEdit,
  readCanvasContents,
  resolveCanvasContents,
  seedCanvasEdit,
  tabCanvasId,
  writeCanvasEdit,
  writeCanvasLinks,
  type CanvasContents,
} from '@inkweld/canvas';
import { readElementRows } from '@inkweld/project-library';
import { nanoid } from 'nanoid';
import * as Y from 'yjs';
import { registerTool } from '../mcp.handler';
import type { McpContext, McpToolResult } from '../mcp.types';
import { MCP_PERMISSIONS } from '../mcp-permissions';
import type { DatabaseInstance } from '../../types/context';
import type { Element } from '../../schemas/element.schemas';
import { activityService } from '../../services/activity.service';
import { logger } from '../../services/logger.service';
import { getStorageService } from '../../services/storage.service';
import { openEditableDocument, type EditableDocument } from '../../services/yjs-document-access';
import { rethrowDocumentReadError } from '../../services/yjs-worker.service';
import { parseProjectParam } from './search.tools';
import { canvasTabKeyProperty, checkElementTab, readTabKey } from './element-tabs';
import { READ_ONLY_TOOL, WRITE_TOOL } from '../tool-annotations';

const mcpCanvasLog = logger.child('MCP-Canvas');

const projectProperty = {
  type: 'string',
  description:
    'Project identifier in "username/slug" format. Use list_projects to discover projects.',
} as const;

const elementIdProperty = {
  type: 'string',
  description:
    'ID of the CANVAS element (create one with create_element, type CANVAS), or of a WORLDBUILDING element with tabKey.',
} as const;

export function errorResult(message: string): McpToolResult {
  return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
}

interface OpenCanvas {
  editable: EditableDocument;
  /** What the canvas is stored under: the element's id, or one for its tab. */
  canvasId: string;
  element: Element;
  elements: Element[];
  contents: CanvasContents;
  needsSeed: boolean;
}

/** Which canvas a tool call is about. */
export interface CanvasTarget {
  elementId: string;
  /** A canvas tab of a worldbuilding element, or `null` for a canvas element. */
  tabKey: string | null;
}

/** Open the project's elements document and find a canvas in it. */
export async function openCanvas(
  ctx: McpContext,
  username: string,
  slug: string,
  { elementId, tabKey }: CanvasTarget
): Promise<OpenCanvas | { error: string }> {
  const editable = await openEditableDocument(`${username}:${slug}:elements/`, {
    env: ctx.env,
    authToken: ctx.authToken,
  });
  const elements = readElementRows(editable.doc.getArray<Element>('elements'));
  const element = elements.find((e) => e.id === elementId);
  if (!element) return { error: `element "${elementId}" not found` };
  if (tabKey !== null) {
    const problem = await checkElementTab(ctx, username, slug, element, tabKey, 'canvas');
    if (problem) return { error: problem };
  } else if (element.type !== 'CANVAS') {
    const hint =
      element.type === 'WORLDBUILDING' ? '. To use one of its canvas tabs, pass its tabKey' : '';
    return { error: `element "${elementId}" is type "${element.type}", not CANVAS${hint}` };
  }
  const canvasId = tabKey === null ? elementId : tabCanvasId(elementId, tabKey);
  const { contents, needsSeed } = resolveCanvasContents(
    readCanvasContents(editable.doc, canvasId),
    element.metadata?.[canvasMetadataKey(canvasId)]
  );
  return { editable, canvasId, element, elements, contents, needsSeed };
}

/** The `elementId` and `tabKey` arguments of a canvas tool. */
export function readCanvasTarget(args: Record<string, unknown>): CanvasTarget | { error: string } {
  const elementId = (typeof args.elementId === 'string' ? args.elementId : '').trim();
  if (!elementId) return { error: 'elementId is required' };
  const tab = readTabKey(args);
  return 'error' in tab ? tab : { elementId, tabKey: tab.tabKey };
}

/** A tool's result, naming the tab as well when the canvas is one's. */
export function withCanvasTab(
  result: Record<string, unknown>,
  { tabKey }: CanvasTarget
): Record<string, unknown> {
  if (tabKey === null) return result;
  const { elementId, elementName, ...rest } = result;
  return { elementId, elementName, tabKey, ...rest };
}

/** The arguments every canvas tool takes. */
export const canvasToolProperties = {
  project: projectProperty,
  elementId: elementIdProperty,
  tabKey: canvasTabKeyProperty,
};

// ============================================
// get_canvas tool
// ============================================

registerTool({
  tool: {
    name: 'get_canvas',
    title: 'Get Canvas',
    annotations: READ_ONLY_TOOL,
    description: GET_CANVAS_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        ...canvasToolProperties,
        ...GET_CANVAS_PROPERTIES,
      },
      required: ['project', 'elementId'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.READ_ELEMENTS],
  async execute(
    ctx: McpContext,
    _db: unknown,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.READ_ELEMENTS);
    if ('error' in result) return result.error;
    const { username, slug } = result.project;

    const target = readCanvasTarget(args);
    if ('error' in target) return errorResult(target.error);
    const { elementId } = target;

    try {
      const canvas = await openCanvas(ctx, username, slug, target);
      if ('error' in canvas) return errorResult(canvas.error);

      const described = describeCanvas(elementId, canvas.element.name, canvas.contents, args);
      if ('error' in described) return errorResult(String(described.error));
      const view = withCanvasTab(described, target);
      return {
        content: [{ type: 'text', text: JSON.stringify(view, null, 2) }],
        structuredContent: view,
      };
    } catch (err) {
      rethrowDocumentReadError(err);
      mcpCanvasLog.error('Error reading canvas', err);
      return errorResult('could not read the canvas');
    }
  },
});

// ============================================
// edit_canvas tool
// ============================================

/**
 * The placed media files that are not in the project. An agent's typo would
 * otherwise only show up as an image that never loads.
 */
async function findMissingMedia(
  ctx: McpContext,
  username: string,
  slug: string,
  references: string[]
): Promise<string[]> {
  const storage = getStorageService(
    ctx.env?.STORAGE as Parameters<typeof getStorageService>[0] | undefined
  );
  const found = await Promise.all(
    references.map(async (ref) => {
      if (ref.startsWith('media://')) {
        return storage.projectFileExists(username, slug, ref.substring('media://'.length));
      }
      // `media:<id>` is a file with that name and any extension.
      const files = await storage.listProjectFiles(
        username,
        slug,
        `${ref.substring('media:'.length)}.`
      );
      return files.length > 0;
    })
  );
  return references.filter((_, index) => !found[index]);
}

registerTool({
  tool: {
    name: 'edit_canvas',
    title: 'Edit Canvas',
    annotations: WRITE_TOOL,
    description: `${EDIT_CANVAS_DESCRIPTION}

Potentially destructive depending on use: the delete list removes objects from the canvas. Keep the undo arguments this tool returns if the edit may need reversing.

To place an image from a file on disk, call create_media_upload first, upload the file to the URL it returns, and use its mediaUrl as src.`,
    inputSchema: {
      type: 'object',
      properties: {
        ...canvasToolProperties,
        ...EDIT_CANVAS_PROPERTIES,
      },
      required: ['project', 'elementId'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.WRITE_ELEMENTS],
  async execute(
    ctx: McpContext,
    db: DatabaseInstance,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.WRITE_ELEMENTS);
    if ('error' in result) return result.error;
    const { username, slug, projectId } = result.project;

    const target = readCanvasTarget(args);
    if ('error' in target) return errorResult(target.error);
    const { elementId } = target;

    try {
      const canvas = await openCanvas(ctx, username, slug, target);
      if ('error' in canvas) return errorResult(canvas.error);
      const { editable, canvasId, element, elements, contents, needsSeed } = canvas;

      const plan = planCanvasEdit(contents, args, {
        canvasElementId: elementId,
        createId: nanoid,
        elementExists: (id) => elements.some((e) => e.id === id),
      });
      if ('error' in plan) return errorResult(plan.error);

      const missing = await findMissingMedia(ctx, username, slug, plan.placedMedia);
      if (missing.length > 0) {
        return errorResult(
          `not in the project's media: ${missing.join(', ')}. Use list_project_media, or upload with create_media_upload.`
        );
      }

      const doc = editable.doc;
      doc.transact(() => {
        // Without the seed, the edit's layers would make the canvas look
        // populated and the contents still in its metadata would be lost.
        if (needsSeed) writeCanvasEdit(Y, doc, canvasId, seedCanvasEdit(contents));
        writeCanvasEdit(Y, doc, canvasId, plan.edit);
        writeCanvasLinks(
          doc,
          elementId,
          plan.linksToCreate,
          plan.relationshipsToRemove,
          new Date().toISOString()
        );
      });
      // Browsers only mirror their own edits, so this one is mirrored too, for
      // the archives, templates and media-usage scan that read it.
      await editable.commit({ mirrorCanvas: canvasId });

      await activityService.recordOrCoalesceEdit(db, {
        projectId,
        userId: ctx.userId,
        entityId: elementId,
        entityName: element.name,
        wordsDelta: 0,
        endWordCount: 0,
        durationMs: 0,
        metadata: {
          source: 'mcp',
          format: 'canvas',
          ...(target.tabKey === null ? {} : { tabKey: target.tabKey }),
        },
      });

      const summary = withCanvasTab(describeCanvasEdit(elementId, element.name, plan), target);
      return {
        content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
        structuredContent: summary,
      };
    } catch (err) {
      rethrowDocumentReadError(err);
      mcpCanvasLog.error('Error editing canvas', err);
      const message = err instanceof Error ? err.message : String(err);
      return errorResult(`could not edit the canvas: ${message}`);
    }
  },
});
