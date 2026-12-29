/**
 * MCP Tools: Visual novels
 *
 * `get_visual_novel` reads a VISUAL_NOVEL element with the story its chapters
 * make, and `update_visual_novel` changes its settings. The settings are JSON
 * in the element's metadata; the chapters are ordinary documents, which these
 * tools only read.
 *
 * What the tools accept, return and check is shared with the browser's WebMCP
 * tools in `@inkweld/visual-novel`; this file only does the storage.
 */
import { yjsFragmentToJson } from '@inkweld/prosemirror/xml';
import {
  describeNovel,
  describeNovelUpdate,
  GET_VISUAL_NOVEL_DESCRIPTION,
  novelConfigMetadata,
  planNovelUpdate,
  readNovelConfig,
  UPDATE_VISUAL_NOVEL_DESCRIPTION,
  UPDATE_VISUAL_NOVEL_PROPERTIES,
  VISUAL_NOVEL_ELEMENT_TYPE,
  type ChapterSource,
  type NovelConfig,
} from '@inkweld/visual-novel';
import * as Y from 'yjs';
import type { Element } from '../../schemas/element.schemas';
import { activityService } from '../../services/activity.service';
import { logger } from '../../services/logger.service';
import { openEditableDocument } from '../../services/yjs-document-access';
import { rethrowDocumentReadError } from '../../services/yjs-worker.service';
import type { DatabaseInstance } from '../../types/context';
import { mapWithConcurrency } from '../../utils/concurrency';
import { registerTool } from '../mcp.handler';
import type { McpContext, McpToolResult } from '../mcp.types';
import { MCP_PERMISSIONS } from '../mcp-permissions';
import { IDEMPOTENT_WRITE_TOOL, READ_ONLY_TOOL } from '../tool-annotations';
import { errorResult } from './canvas.tools';
import { parseProjectParam } from './search.tools';
import { changeElements, getElements } from './yjs-runtime';

const mcpNovelLog = logger.child('MCP-VisualNovel');

/** Chapter documents read at once. */
const CHAPTER_CONCURRENCY = 5;

const toolProperties = {
  project: {
    type: 'string',
    description:
      'Project identifier in "username/slug" format. Use list_projects to discover projects.',
  },
  elementId: {
    type: 'string',
    description:
      'ID of the VISUAL_NOVEL element. Create one with create_element, type VISUAL_NOVEL.',
  },
} as const;

function readElementId(args: Record<string, unknown>): string {
  return (typeof args.elementId === 'string' ? args.elementId : '').trim();
}

function findNovel(elements: Element[], elementId: string): Element | { error: string } {
  const element = elements.find((e) => e.id === elementId);
  if (!element) return { error: `element "${elementId}" not found` };
  if (element.type !== VISUAL_NOVEL_ELEMENT_TYPE) {
    return { error: `element "${elementId}" is type "${element.type}", not VISUAL_NOVEL` };
  }
  return element;
}

/** The project's elements with `config` stored in the novel `element`. */
function withConfig(update: {
  elements: Element[];
  element: Element;
  config: NovelConfig;
}): Element[] {
  const { elements, element, config } = update;
  return elements.with(elements.indexOf(element), {
    ...element,
    version: element.version + 1,
    metadata: { ...element.metadata, ...novelConfigMetadata(config) },
  });
}

/** The chapters of a novel. One that is no longer a document has no content. */
function readChapters(
  ctx: McpContext,
  projectPath: string,
  config: NovelConfig,
  elements: Element[]
): Promise<ChapterSource[]> {
  return mapWithConcurrency(config.chapters, CHAPTER_CONCURRENCY, async (id) => {
    const element = elements.find((e) => e.id === id);
    if (element?.type !== 'ITEM') return { id, title: element?.name ?? id, content: null };
    const { doc } = await openEditableDocument(`${projectPath}:${id}/`, {
      env: ctx.env,
      authToken: ctx.authToken,
    });
    const content = yjsFragmentToJson(Y, doc.getXmlFragment('prosemirror'));
    return { id, title: element.name, content };
  });
}

function jsonResult(value: Record<string, unknown>): McpToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    structuredContent: value,
  };
}

// ============================================
// get_visual_novel tool
// ============================================

registerTool({
  tool: {
    name: 'get_visual_novel',
    title: 'Get Visual Novel',
    annotations: READ_ONLY_TOOL,
    description: GET_VISUAL_NOVEL_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: toolProperties,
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

    const elementId = readElementId(args);
    if (!elementId) return errorResult('elementId is required');

    try {
      const elements = await getElements(ctx, username, slug);
      const element = findNovel(elements, elementId);
      if ('error' in element) return errorResult(element.error);

      const config = readNovelConfig(element.metadata);
      const chapters = await readChapters(ctx, `${username}:${slug}`, config, elements);
      return jsonResult(
        describeNovel({ elementId, elementName: element.name, config, chapters, elements })
      );
    } catch (err) {
      rethrowDocumentReadError(err);
      mcpNovelLog.error('Error reading visual novel', err);
      return errorResult('could not read the visual novel');
    }
  },
});

// ============================================
// update_visual_novel tool
// ============================================

registerTool({
  tool: {
    name: 'update_visual_novel',
    title: 'Update Visual Novel',
    annotations: IDEMPOTENT_WRITE_TOOL,
    description: UPDATE_VISUAL_NOVEL_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: { ...toolProperties, ...UPDATE_VISUAL_NOVEL_PROPERTIES },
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

    const elementId = readElementId(args);
    if (!elementId) return errorResult('elementId is required');

    /** The update, worked out against the project as it is in `elements`. */
    const plan = (elements: Element[]) => {
      const element = findNovel(elements, elementId);
      if ('error' in element) return element;
      const update = planNovelUpdate(readNovelConfig(element.metadata), args, elements);
      return 'error' in update ? update : { ...update, element, elements };
    };

    try {
      const draft = plan(await getElements(ctx, username, slug));
      if ('error' in draft) return errorResult(draft.error);
      const chapters = await readChapters(ctx, `${username}:${slug}`, draft.config, draft.elements);

      // Worked out again: reading the chapters gave others time to change the project.
      const update = await changeElements(ctx, username, slug, (current) => {
        const result = plan(current);
        return { elements: 'error' in result ? current : withConfig(result), result };
      });
      if ('error' in update) return errorResult(update.error);
      const { config, changed, element, elements } = update;

      await activityService.recordOrCoalesceEdit(db, {
        projectId,
        userId: ctx.userId,
        entityId: elementId,
        entityName: element.name,
        wordsDelta: 0,
        endWordCount: 0,
        durationMs: 0,
        metadata: { source: 'mcp', format: 'visual-novel' },
      });

      const view = describeNovel({
        elementId,
        elementName: element.name,
        config,
        chapters,
        elements,
      });
      return jsonResult(describeNovelUpdate(view, changed));
    } catch (err) {
      rethrowDocumentReadError(err);
      mcpNovelLog.error('Error updating visual novel', err);
      const message = err instanceof Error ? err.message : String(err);
      return errorResult(`could not update the visual novel: ${message}`);
    }
  },
});
