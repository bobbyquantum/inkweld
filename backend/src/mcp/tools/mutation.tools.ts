/**
 * MCP Tools: Mutation Operations
 *
 * Tools for creating, updating, and deleting elements and worldbuilding data.
 * Changes sync in real-time to all connected clients via Yjs.
 *
 * All tools require a `project` parameter in the format "username/slug" to specify
 * which project to operate on. This enables multi-project access for OAuth authentication.
 *
 * IMPORTANT: Inkweld uses a **positional hierarchy** model:
 * - Elements are stored in a flat array
 * - Parent-child relationships are determined by ARRAY POSITION + LEVEL
 * - Children must IMMEDIATELY FOLLOW their parent in the array
 * - A child's level must be exactly parent.level + 1
 *
 * This file uses helper functions from tree-helpers.ts to maintain this structure.
 *
 * Runtime-aware: Works on both Bun (LevelDB) and Cloudflare Workers (DO HTTP API).
 */

import { nanoid } from 'nanoid';
import { registerTool } from '../mcp.handler';
import type { McpContext, McpToolResult, ActiveProjectContext } from '../mcp.types';
import { getProjectByKey, hasProjectPermission } from '../mcp.types';
import { MCP_PERMISSIONS } from '../mcp-permissions';
import { type Element, type ElementType, ELEMENT_TYPES } from '../../schemas/element.schemas';
import { logger } from '../../services/logger.service';
import type { DatabaseInstance } from '../../types/context';
import { activityService } from '../../services/activity.service';
import {
  isCloudflareWorkers,
  getElements as runtimeGetElements,
  changeElements as runtimeChangeElements,
  getWorkerWorldbuildingData,
  updateElementMaps,
  updateWorldbuilding,
  updateDocumentContent as runtimeUpdateDocumentContent,
  getDocumentContent as runtimeGetDocumentContent,
  getRelationships as runtimeGetRelationships,
  addRelationship as runtimeAddRelationship,
  applyRelationshipChanges as runtimeApplyRelationshipChanges,
  reconcileRelationshipFields as runtimeReconcileRelationshipFields,
  deleteWorldbuildingPaths as runtimeDeleteWorldbuildingPaths,
  removeTagsOfElements as runtimeRemoveTagsOfElements,
  getSchemas as runtimeGetSchemas,
  getRelationshipTypes as runtimeGetRelationshipTypes,
  getElementSchema as runtimeGetElementSchema,
  type Relationship,
  type RelationshipType,
} from './yjs-runtime';
import { firstResultSequential } from '@inkweld/async';
import {
  parseRelationshipFieldValue,
  type RelationshipFieldDefinition,
  relationshipFieldLinkErrors,
  relationshipFieldsOfSchema,
  PROSE_TABS_SNAPSHOT_KEY,
} from '@inkweld/project-library';
import { STORY_XML_HELP, VISUAL_NOVEL_ELEMENT_TYPE } from '@inkweld/visual-novel';
import {
  identityProblems,
  readTemplateFields,
  routeWorldbuildingFields,
  schemaFieldKeys,
  splitRelationshipUpdates,
  worldbuildingDefaults,
} from './worldbuilding-fields';
import {
  checkWritableProse,
  proseTabKeyProperty,
  readTabKey,
  replaceProseTab,
} from './element-tabs';
import { proseTabFragmentNames, withProseTabs, type ProseTabSource } from '../../utils/prose-tabs';

const mcpMutLog = logger.child('MCP-Mutation');

/** Returns the activity actor fields for the current MCP context. */
function mcpActor(ctx: McpContext): { userId: string } {
  return { userId: ctx.userId };
}

/**
 * Take removed elements off their tags, so they stop counting towards a tag
 * and an element given the same id later doesn't inherit them. Best effort:
 * the elements are already gone, so a failure is only logged.
 */
async function clearTagsOfRemovedElements(
  ctx: McpContext,
  username: string,
  slug: string,
  elementIds: string[]
): Promise<void> {
  if (elementIds.length === 0) return;
  try {
    await runtimeRemoveTagsOfElements(ctx, username, slug, elementIds);
  } catch (err) {
    mcpMutLog.warn('Could not remove tags of removed elements', { error: err });
  }
}

/**
 * Read the pre-update word count for a document so the activity event
 * can record a real `wordsDelta` instead of always 0. Best-effort: on
 * failure (e.g. the document doesn't exist yet on this runtime), the
 * prior count defaults to 0 and `reliable` is set to `false` so the
 * caller can flag the recorded event as an estimate.
 */
async function readPreUpdateWordCount(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string
): Promise<{ preWordCount: number; reliable: boolean }> {
  try {
    const pre = await runtimeGetDocumentContent(ctx, username, slug, elementId);
    return { preWordCount: pre.wordCount, reliable: true };
  } catch (err) {
    mcpMutLog.warn(`Could not read pre-update word count for ${elementId}; defaulting to 0`, {
      error: err instanceof Error ? err.message : String(err),
    });
    return { preWordCount: 0, reliable: false };
  }
}
import {
  type ElementInput,
  elementInputError,
  elementsFromInput,
  insertElement,
  removeElement,
  moveElement,
  sortChildren,
  getDirectChildren,
  getSubtree,
  findParentByPosition,
  TreeError,
} from './tree-helpers';
import { describeUnreadableXml } from '@inkweld/prosemirror/xml';
import { xmlContentToText, yjsFragmentToXml } from '../../utils/xml-utils';
import { schemaContentHash } from '../../utils/schema-hash';
import {
  countXmlWords,
  describeReplaceLoss,
  markdownInputToXml,
  openSectionedDocument,
} from './document-sections';
import { DESTRUCTIVE_TOOL, IDEMPOTENT_WRITE_TOOL, WRITE_TOOL } from '../tool-annotations';
import { LibraryToolError, resolveRow } from './library-store';

/**
 * Common project parameter schema for all mutation tools
 */
const projectPropertySchema = {
  type: 'string',
  description:
    'Project identifier in "username/slug" format. Use the list_projects tool to discover available projects.',
} as const;

/**
 * Parse project parameter and validate permission
 * Returns project context or error result
 */
function parseProjectParam(
  ctx: McpContext,
  projectArg: unknown,
  permission: string
): { project: ActiveProjectContext } | { error: McpToolResult } {
  const projectStr = (typeof projectArg === 'string' ? projectArg : '').trim();
  if (!projectStr) {
    return {
      error: {
        content: [
          {
            type: 'text',
            text: 'Error: project parameter is required. Use "username/slug" format.',
          },
        ],
        isError: true,
      },
    };
  }

  const parts = projectStr.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      error: {
        content: [
          {
            type: 'text',
            text: `Error: invalid project format "${projectStr}". Use "username/slug" format.`,
          },
        ],
        isError: true,
      },
    };
  }

  const [username, slug] = parts;
  const project = getProjectByKey(ctx, username, slug);

  if (!project) {
    return {
      error: {
        content: [
          {
            type: 'text',
            text: `Error: No access to project "${projectStr}". Check your authorized projects.`,
          },
        ],
        isError: true,
      },
    };
  }

  if (!hasProjectPermission(ctx, username, slug, permission)) {
    return {
      error: {
        content: [
          {
            type: 'text',
            text: `Error: No "${permission}" permission for project "${projectStr}".`,
          },
        ],
        isError: true,
      },
    };
  }

  return { project };
}

/**
 * Collect all direct children of a given parent from a flat elements array.
 */
function collectSiblings(
  elements: Element[],
  parentId: string | null
): { element: Element; index: number }[] {
  const siblings: { element: Element; index: number }[] = [];
  for (let i = 0; i < elements.length; i++) {
    const parent = findParentByPosition(elements, i);
    if ((parent?.id ?? null) === parentId) {
      siblings.push({ element: elements[i], index: i });
    }
  }
  return siblings;
}

/** The place among its siblings that an element is asked to take. */
type NewPlace = { afterElementId: string } | { position: number };

/**
 * Which place that is in `parentId`, counted without the element itself, and
 * the sibling before it. A position of -1, or beyond the end, is the last one.
 */
function resolvePlace(
  elements: Element[],
  elementId: string,
  parentId: string | null,
  place: NewPlace
): { position: number; siblingBefore: Element | null } {
  const others = collectSiblings(elements, parentId)
    .map((sibling) => sibling.element)
    .filter((sibling) => sibling.id !== elementId);

  let position: number;
  if ('afterElementId' in place) {
    position = others.findIndex((sibling) => sibling.id === place.afterElementId) + 1;
    if (position === 0) {
      throw new TreeError(`"${place.afterElementId}" is not a sibling of "${elementId}"`);
    }
  } else {
    const isLast = place.position === -1 || place.position > others.length;
    position = isLast ? others.length : place.position;
  }
  return { position, siblingBefore: others[position - 1] ?? null };
}

/**
 * What an agent can do that wants to put others into `element`. One that is
 * only refused makes a folder of the chapter, which hides the chapter's text.
 */
function folderAdvice({ name }: Element): string {
  return `Only folders hold other elements: create a folder, and move "${name}" and the others into it.`;
}

/**
 * Why `element` has to keep its type; undefined when it can become a `type`.
 * No page, search, book or backup shows what an element of another type holds.
 */
async function typeChangeError(
  ctx: McpContext,
  username: string,
  slug: string,
  element: Element,
  type: ElementType
): Promise<string | undefined> {
  // A folder holds nothing but its place in the tree
  if (type === element.type || element.type === 'FOLDER') return undefined;
  if (element.type === 'ITEM') {
    const { xmlContent } = await runtimeGetDocumentContent(ctx, username, slug, element.id);
    if (isBlankText(xmlContent)) return undefined;
  }
  const advice = type === 'FOLDER' ? folderAdvice(element) : 'Create a new element for it.';
  return (
    `"${element.name}" (${element.type}) cannot become a ${type}: ` +
    `the app, the published book and backups would leave out what it holds. ${advice}`
  );
}

/** Whether a document's `xml` is empty, apart from paragraphs with nothing in them. */
function isBlankText(xml: string): boolean {
  return xml.replaceAll(/<\/?(?:paragraph|heading)\b[^<>]*>/g, '').trim() === '';
}

/**
 * An element of `elements` that would stand below one that isn't a folder,
 * and doesn't stand there in `previous`; undefined when there is none.
 */
function misplacedElement(
  elements: Element[],
  previous: Element[]
): { element: Element; parent: Element } | undefined {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const before = new Map(previous.map((element) => [element.id, element]));
  for (const element of elements) {
    const parent = byId.get(element.parentId ?? '');
    if (!parent || parent.type === 'FOLDER') continue;
    const isAsBefore =
      before.get(element.id)?.parentId === parent.id && before.get(parent.id)?.type !== 'FOLDER';
    if (!isAsBefore) return { element, parent };
  }
  return undefined;
}

/** The tree with `element` as the last one in `parentId`. */
function withNewElement(elements: Element[], element: Element, parentId: string | null): Element[] {
  validateMoveParent(elements, parentId);
  return insertElement(elements, element, parentId);
}

/** Where an element is in the tree, for a change that is about to be made to it. */
function elementIndex(elements: Element[], elementId: string): number {
  const index = elements.findIndex((e) => e.id === elementId);
  if (index === -1) throw new TreeError(`element "${elementId}" not found`);
  return index;
}

/** The answer to an error of a tool. What the agent can put right isn't logged. */
function mutationError(doing: string, err: unknown): McpToolResult {
  if (err instanceof TreeError || err instanceof LibraryToolError) {
    return toErrorResult(`Error: ${err.message}`);
  }
  mcpMutLog.error(`Error ${doing}`, err);
  return toErrorResult(`Error ${doing}: ${err}`);
}

// ============================================
// create_element tool
// ============================================

registerTool({
  tool: {
    name: 'create_element',
    title: 'Create Element',
    annotations: WRITE_TOOL,
    description: `Create a new element in the project tree. Returns the ID of the created element.

IMPORTANT: Elements use positional hierarchy. The new element will be inserted:
- At the END of the parent's children (if parentId specified)
- At the END of root elements (if no parentId)

Use move_elements or reorder_element to reposition after creation.`,
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        name: {
          type: 'string',
          description: 'Name of the element',
        },
        type: {
          type: 'string',
          enum: ELEMENT_TYPES,
          description:
            'Type of element: FOLDER, ITEM (document), WORLDBUILDING, RELATIONSHIP_CHART, CANVAS (see edit_canvas), TIMELINE or VISUAL_NOVEL (see update_visual_novel)',
        },
        schemaId: {
          type: 'string',
          description:
            'Template of a WORLDBUILDING element: its ID (e.g., "character-v1", "location-v1") or its name. It has to be one of the project (get_project_schemas lists them). Without a template the element has no fields, and the app has no way to give it one later.',
        },
        parentId: {
          type: 'string',
          description:
            'Optional ID of the folder to create it in. If omitted, creates at root level.',
        },
      },
      required: ['project', 'name', 'type'],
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
    const { username, slug } = result.project;

    const name = (typeof args.name === 'string' ? args.name : '').trim();
    const type = (typeof args.type === 'string' ? args.type : 'ITEM') as ElementType;
    const schemaId = typeof args.schemaId === 'string' ? args.schemaId.trim() : undefined;
    const parentId = typeof args.parentId === 'string' ? args.parentId.trim() || null : null;

    // Validate
    if (!name) {
      return {
        content: [{ type: 'text', text: 'Error: name is required' }],
        isError: true,
      };
    }

    if (!ELEMENT_TYPES.includes(type)) {
      return {
        content: [{ type: 'text', text: `Error: invalid type "${type}"` }],
        isError: true,
      };
    }

    if (schemaId && type !== 'WORLDBUILDING') {
      return {
        content: [
          {
            type: 'text',
            text: 'Error: schemaId is only valid for type "WORLDBUILDING"',
          },
        ],
        isError: true,
      };
    }

    try {
      const template = schemaId
        ? resolveRow(
            await runtimeGetSchemas(ctx, username, slug),
            schemaId,
            'template',
            'get_project_schemas'
          )
        : undefined;

      // Create new element (level will be set by insertElement)
      const newElement: Element = {
        id: nanoid(),
        name,
        type,
        schemaId: template?.id,
        parentId,
        level: 0, // Will be calculated
        expandable: type === 'FOLDER',
        order: 0, // Will be calculated
        version: 0,
        metadata: {},
      };

      // Bind the worldbuilding doc (schemaId + schema copy) before the element
      // is published, so a client that opens it immediately never races the
      // copy and has its own edits overwritten. Not for a parent that can't have it.
      if (template) {
        validateMoveParent(await runtimeGetElements(ctx, username, slug), parentId);
        await initializeWorldbuildingDoc(ctx, username, slug, newElement.id, name, template);
      }

      const insertedElement = await runtimeChangeElements(ctx, username, slug, (current) => {
        const elements = withNewElement(current, newElement, parentId);
        return { elements, result: elements.find((e) => e.id === newElement.id) };
      });

      await activityService.record(db, {
        projectId: result.project.projectId,
        ...mcpActor(ctx),
        eventType: 'element_created',
        entityId: newElement.id,
        entityName: name,
      });

      return {
        content: [
          {
            type: 'text',
            text: `Created ${type} "${name}" with ID ${newElement.id}`,
          },
        ],
        structuredContent: {
          success: true,
          element: insertedElement,
        },
      };
    } catch (err) {
      return mutationError('creating element', err);
    }
  },
});

/**
 * Bind a freshly created WORLDBUILDING element to its template, give it the
 * template's empty field skeleton and copy the shared schema into the element
 * doc. Elements own a copy of their schema (see frontend
 * WorldbuildingService.getElementSchemaState); copying it at creation avoids
 * the recovery path on first open.
 */
async function initializeWorldbuildingDoc(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  name: string,
  template: Awaited<ReturnType<typeof runtimeGetSchemas>>[number]
): Promise<void> {
  const defaults = worldbuildingDefaults(template);
  const now = new Date().toISOString();
  await updateWorldbuilding(
    ctx,
    username,
    slug,
    elementId,
    {
      ...defaults.worldbuilding,
      schemaId: template.id,
      id: elementId,
      name,
      createdDate: now,
      lastModified: now,
    },
    'worldbuilding'
  );

  try {
    await updateWorldbuilding(
      ctx,
      username,
      slug,
      elementId,
      { snapshot: template, baseHash: schemaContentHash(template), baseSchemaId: template.id },
      'schema'
    );
    if (Object.keys(defaults.identity).length > 0) {
      await updateWorldbuilding(ctx, username, slug, elementId, defaults.identity, 'identity');
    }
  } catch (schemaErr) {
    mcpMutLog.warn('Failed to copy schema into new worldbuilding element', {
      elementId,
      error: schemaErr instanceof Error ? schemaErr.message : String(schemaErr),
    });
  }
}

// ============================================
// replace_all_elements tool
// ============================================

registerTool({
  tool: {
    name: 'replace_all_elements',
    title: 'Replace All Elements',
    annotations: DESTRUCTIVE_TOOL,
    description: `Replace the project's whole element tree with a new list, for bulk restructuring.

An element whose id is already in the project keeps its contents (text, fields, canvas, timeline, chart, scene details, tags); only its name, type and place change. Give new elements new ids.

CRITICAL: Elements must be in correct positional order:
- Children must IMMEDIATELY FOLLOW their parent in the array
- Level must be correct (parent.level + 1 for children)
- The array order determines the tree structure

Only a FOLDER can have children. An element keeps its type, unless it is a folder or a document without text.

This tool will normalize the elements (fix order values and parentIds).

WARNING: Every element that is not in the list is deleted.`,
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        elements: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Unique element ID' },
              name: { type: 'string', description: 'Element name' },
              type: {
                type: 'string',
                enum: ELEMENT_TYPES,
                description: 'Element type',
              },
              level: {
                type: 'number',
                description: 'Nesting level (0 for root, 1 for first-level children, etc.)',
              },
            },
            required: ['id', 'name', 'type', 'level'],
          },
          description: `Array of elements in POSITIONAL ORDER:
- Root elements at level 0
- Children immediately after their parent at level parent+1
- Example: [Folder(L0), Child1(L1), Child2(L1), NextFolder(L0), ...]`,
        },
      },
      required: ['project', 'elements'],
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
    const { username, slug } = result.project;

    if (!Array.isArray(args.elements)) {
      return toErrorResult('Error: elements array is required');
    }
    const input = args.elements as ElementInput[];
    const inputError = elementInputError(input);
    if (inputError) return toErrorResult(`Error: nothing was changed. ${inputError}`);

    try {
      const stored = new Map(
        (await runtimeGetElements(ctx, username, slug)).map((element) => [element.id, element])
      );
      // One document at a time: it is held in memory while it is looked at
      const typeError = await firstResultSequential(input, ({ id, type }) => {
        const element = stored.get(id);
        return element && typeChangeError(ctx, username, slug, element, type);
      });
      if (typeError) return toErrorResult(`Error: nothing was changed. ${typeError}`);

      const { previous, removed } = await runtimeChangeElements(ctx, username, slug, (previous) => {
        if (input.length === 0 && previous.length > 0) {
          throw new TreeError(
            'nothing was changed. The list is empty. Use delete_element to remove elements.'
          );
        }
        const elements = elementsFromInput(input, previous);
        const misplaced = misplacedElement(elements, previous);
        if (misplaced) {
          const { element, parent } = misplaced;
          throw new TreeError(
            `nothing was changed. "${element.name}" is in "${parent.name}", which is not a folder. ${folderAdvice(parent)}`
          );
        }
        const newIds = new Set(elements.map((e) => e.id));
        return {
          elements,
          result: { previous, removed: previous.filter((e) => !newIds.has(e.id)) },
        };
      });

      // Elements left out are gone: take their tags off, or an element given
      // the same id later would inherit them. Elements kept keep their tags.
      await clearTagsOfRemovedElements(
        ctx,
        username,
        slug,
        removed.map((e) => e.id)
      );
      const kept = previous.length - removed.length;
      const added = input.length - kept;

      await activityService.record(db, {
        projectId: result.project.projectId,
        ...mcpActor(ctx),
        eventType: 'elements_reorganized',
        entityId: null,
        entityName: null,
        metadata: {
          action: 'replace_all_elements',
          count: input.length,
        },
      });

      const removedList = removed.map(({ id, name }) => `\n- "${name}" (${id})`).join('');
      return {
        content: [
          {
            type: 'text',
            text:
              `Replaced the element tree: ${kept} elements kept their contents, ${added} added, ` +
              `${removed.length} deleted${removedList}`,
          },
        ],
        structuredContent: {
          success: true,
          count: input.length,
          kept,
          added,
          deleted: removed.map(({ id, name }) => ({ id, name })),
        },
      };
    } catch (err) {
      return mutationError('replacing elements', err);
    }
  },
});

// ============================================
// update_element tool
// ============================================

/** The name and the type that `update_element` is asked for, or what is wrong with them. */
function requestedChanges(args: Record<string, unknown>): {
  newName?: string;
  newType?: ElementType;
  problem?: string;
} {
  const newName = typeof args.name === 'string' ? args.name.trim() : undefined;
  const newType = typeof args.type === 'string' ? (args.type as ElementType) : undefined;
  if (newType && !ELEMENT_TYPES.includes(newType)) return { problem: `invalid type "${newType}"` };
  if (newName === '') return { problem: 'name cannot be empty' };
  if (newName === undefined && newType === undefined) {
    return { problem: 'at least one of name or type must be provided' };
  }
  return { newName, newType };
}

registerTool({
  tool: {
    name: 'update_element',
    title: 'Update Element',
    annotations: IDEMPOTENT_WRITE_TOOL,
    description: `Update an existing element's properties (name, type).

Only a folder without children or a document without text can change its type: anything else holds what the new type doesn't show. To group a chapter with others, create a folder and move the chapter into it.

NOTE: To change an element's parent or position, use move_elements instead.
This tool only updates name and type without changing position.`,
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        elementId: {
          type: 'string',
          description: 'ID of the element to update',
        },
        name: {
          type: 'string',
          description: 'New name for the element',
        },
        type: {
          type: 'string',
          enum: ELEMENT_TYPES,
          description: 'New type for the element',
        },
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
    const { username, slug } = result.project;

    const elementId = String(args.elementId);
    if (!elementId) return toErrorResult('Error: elementId is required');
    const { newName, newType, problem } = requestedChanges(args);
    if (problem) return toErrorResult(`Error: ${problem}`);

    try {
      if (newType) {
        const elements = await runtimeGetElements(ctx, username, slug);
        const element = elements[elementIndex(elements, elementId)];
        const typeError = await typeChangeError(ctx, username, slug, element, newType);
        if (typeError) return toErrorResult(`Error: nothing was changed. ${typeError}`);
      }

      const { oldName, element } = await runtimeChangeElements(ctx, username, slug, (current) => {
        const index = elementIndex(current, elementId);
        const stored = current[index];
        const type = newType ?? stored.type;
        const isParent = getDirectChildren(current, index).length > 0;
        if (type !== stored.type && type !== 'FOLDER' && isParent) {
          throw new TreeError(
            `nothing was changed. "${stored.name}" holds other elements, and only a folder can. Move them out of it first.`
          );
        }
        const element: Element = {
          ...stored,
          name: newName ?? stored.name,
          type,
          version: (stored.version || 0) + 1,
          expandable: type === 'FOLDER',
        };
        // In place: neither the position nor the level change
        return {
          elements: current.with(index, element),
          result: { oldName: stored.name, element },
        };
      });

      // Record rename activity
      if (newName !== undefined) {
        await activityService.record(db, {
          projectId: result.project.projectId,
          ...mcpActor(ctx),
          eventType: 'element_renamed',
          entityId: elementId,
          entityName: newName,
          metadata: { oldName },
        });
      }

      const changes: string[] = [];
      if (newName !== undefined) changes.push(`name="${newName}"`);
      if (newType !== undefined) changes.push(`type=${newType}`);

      return {
        content: [
          {
            type: 'text',
            text: `Updated element "${oldName}": ${changes.join(', ')}`,
          },
        ],
        structuredContent: {
          success: true,
          element,
        },
      };
    } catch (err) {
      return mutationError('updating element', err);
    }
  },
});

// ============================================
// delete_element tool
// ============================================

registerTool({
  tool: {
    name: 'delete_element',
    title: 'Delete Element',
    annotations: DESTRUCTIVE_TOOL,
    description: `Delete an element from the project.

WARNING: This also deletes all POSITIONAL descendants (children that follow
this element in the array at deeper levels).`,
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        elementId: {
          type: 'string',
          description: 'ID of the element to delete',
        },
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
    const { username, slug } = result.project;

    const elementId = String(args.elementId);

    if (!elementId) {
      return {
        content: [{ type: 'text', text: 'Error: elementId is required' }],
        isError: true,
      };
    }

    try {
      const subtree = await runtimeChangeElements(ctx, username, slug, (current) => ({
        result: getSubtree(current, elementIndex(current, elementId)),
        elements: removeElement(current, elementId),
      }));
      const [element] = subtree;

      await clearTagsOfRemovedElements(
        ctx,
        username,
        slug,
        subtree.map((e) => e.id)
      );

      await activityService.record(db, {
        projectId: result.project.projectId,
        ...mcpActor(ctx),
        eventType: 'element_deleted',
        entityId: elementId,
        entityName: element.name,
      });

      return {
        content: [
          {
            type: 'text',
            text: `Deleted element "${element.name}" and ${subtree.length - 1} descendants`,
          },
        ],
        structuredContent: {
          success: true,
          deletedIds: subtree.map((e) => e.id),
          deletedCount: subtree.length,
        },
      };
    } catch (err) {
      return mutationError('deleting element', err);
    }
  },
});

// ============================================
// move_elements tool
// ============================================

registerTool({
  tool: {
    name: 'move_elements',
    title: 'Move Elements',
    annotations: IDEMPOTENT_WRITE_TOOL,
    description: `Move one or more elements to a different parent folder.

This properly handles the positional hierarchy:
- Elements (and their subtrees) are removed from their current position
- They are inserted at the end of the new parent's children
- All levels are adjusted automatically

To move multiple elements, call this tool multiple times or provide all IDs.`,
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        elementIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Array of element IDs to move',
        },
        newParentId: {
          type: 'string',
          nullable: true,
          description: 'ID of the new parent folder. Use null or empty string for root level.',
        },
      },
      required: ['project', 'elementIds', 'newParentId'],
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
    const { username, slug } = result.project;

    const parsedArgs = parseMoveElementsArgs(args);
    if ('error' in parsedArgs) return parsedArgs.error;
    const { elementIds, newParentId } = parsedArgs;

    try {
      const { movedElements, errors } = await runtimeChangeElements(
        ctx,
        username,
        slug,
        (current) => {
          validateMoveParent(current, newParentId);
          const moved = moveRequestedElements(current, elementIds, newParentId);
          if (moved.movedElements.length === 0) {
            throw new TreeError(`no elements moved. Errors: ${moved.errors.join(', ')}`);
          }
          return { elements: moved.currentElements, result: moved };
        }
      );

      await activityService.record(db, {
        projectId: result.project.projectId,
        ...mcpActor(ctx),
        eventType: 'elements_reorganized',
        entityId: null,
        entityName: null,
        metadata: {
          action: 'move_elements',
          movedElements,
          newParentId,
          errors,
        },
      });

      const errorSuffix = errors.length > 0 ? ` (errors: ${errors.join(', ')})` : '';

      return {
        content: [
          {
            type: 'text',
            text: `Moved ${movedElements.length} elements to ${newParentId || 'root'}: ${movedElements.join(', ')}${errorSuffix}`,
          },
        ],
        structuredContent: {
          success: true,
          movedCount: movedElements.length,
          movedElements,
          newParentId,
          errors,
        },
      };
    } catch (err) {
      return mutationError('moving elements', err);
    }
  },
});

export function parseMoveElementsArgs(
  args: Record<string, unknown>
): { elementIds: string[]; newParentId: string | null } | { error: McpToolResult } {
  const elementIds = args.elementIds as string[] | undefined;
  if (!elementIds || !Array.isArray(elementIds) || elementIds.length === 0) {
    return {
      error: {
        content: [{ type: 'text', text: 'Error: elementIds array is required' }],
        isError: true,
      },
    };
  }

  const newParentId =
    typeof args.newParentId === 'string' && args.newParentId !== '' ? args.newParentId : null;

  return { elementIds, newParentId };
}

/** Throws when `newParentId` can't hold other elements. */
export function validateMoveParent(elements: Element[], newParentId: string | null): void {
  if (!newParentId) return;

  const parent = elements.find((e) => e.id === newParentId);
  if (!parent) throw new TreeError(`parent "${newParentId}" not found`);
  if (parent.type !== 'FOLDER') {
    throw new TreeError(`parent "${newParentId}" is not a folder. ${folderAdvice(parent)}`);
  }
}

export function moveRequestedElements(
  initialElements: Element[],
  elementIds: string[],
  newParentId: string | null
): { currentElements: Element[]; movedElements: string[]; errors: string[] } {
  const filteredRoots = filterMoveRootIds(initialElements, elementIds);

  const originalNameById = new Map(initialElements.map((element) => [element.id, element.name]));
  let currentElements = initialElements;
  const movedElements: string[] = [];
  const errors: string[] = [];

  for (const id of filteredRoots) {
    try {
      currentElements = moveElement(currentElements, id, newParentId);
      const originalName = originalNameById.get(id);
      if (originalName) movedElements.push(originalName);
    } catch (err) {
      errors.push(`${id}: ${err}`);
    }
  }

  return { currentElements, movedElements, errors };
}

export function filterMoveRootIds(initialElements: Element[], elementIds: string[]): string[] {
  const elementIndexById = new Map(initialElements.map((element, index) => [element.id, index]));
  const selectedIdSet = new Set(elementIds);

  return elementIds.filter((id) => {
    const index = elementIndexById.get(id);
    if (index === undefined) return true;

    // Keep only top-level selected roots by dropping any selected id with a selected ancestor.
    let currentIndex = index;
    while (true) {
      const parent = findParentByPosition(initialElements, currentIndex);
      if (!parent) return true;
      if (selectedIdSet.has(parent.id)) return false;

      const parentIndex = elementIndexById.get(parent.id);
      if (parentIndex === undefined) return true;
      currentIndex = parentIndex;
    }
  });
}

// ============================================
// reorder_element tool
// ============================================

/** The place that the arguments of reorder_element name, if they name one. */
function readNewPlace({ afterElementId, position }: Record<string, unknown>): NewPlace | null {
  if (typeof afterElementId === 'string' && afterElementId) return { afterElementId };
  return typeof position === 'number' ? { position } : null;
}

registerTool({
  tool: {
    name: 'reorder_element',
    title: 'Reorder Element',
    annotations: IDEMPOTENT_WRITE_TOOL,
    description: `Move an element to a different position within its parent (reorder siblings).

This uses positional hierarchy - it moves the element (and its subtree)
to a new position among its siblings.`,
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        elementId: {
          type: 'string',
          description: 'ID of the element to move',
        },
        afterElementId: {
          type: 'string',
          description:
            'Move after this sibling element ID. The moved element will appear immediately after this sibling (and after its children).',
        },
        position: {
          type: 'integer',
          description:
            'Alternative to afterElementId: the place that the element has among its siblings afterwards (0 = first, -1 = last). Only used if afterElementId not provided.',
        },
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
    const { username, slug } = result.project;

    const elementId = String(args.elementId);
    const place = readNewPlace(args);

    if (!elementId) {
      return {
        content: [{ type: 'text', text: 'Error: elementId is required' }],
        isError: true,
      };
    }

    if (!place) return toErrorResult('Error: either afterElementId or position is required');
    if ('position' in place && place.position < -1) {
      return toErrorResult('Error: position must be 0 (first) or more, or -1 (last)');
    }

    try {
      const { element, position, siblingBefore } = await runtimeChangeElements(
        ctx,
        username,
        slug,
        (current) => {
          const index = elementIndex(current, elementId);
          const parentId = findParentByPosition(current, index)?.id ?? null;
          const { position, siblingBefore } = resolvePlace(current, elementId, parentId, place);
          return {
            elements: moveElement(current, elementId, parentId, siblingBefore?.id ?? null),
            result: { element: current[index], position, siblingBefore },
          };
        }
      );

      await activityService.record(db, {
        projectId: result.project.projectId,
        ...mcpActor(ctx),
        eventType: 'elements_reorganized',
        entityId: elementId,
        entityName: element.name,
        metadata: { action: 'reorder_element', ...place },
      });

      const where = siblingBefore ? `after "${siblingBefore.name}"` : 'the first one';
      return {
        content: [
          {
            type: 'text',
            text: `Reordered element "${element.name}": it is at position ${position} now, ${where}`,
          },
        ],
        structuredContent: {
          success: true,
          elementId,
          position,
          afterElementId: siblingBefore?.id ?? null,
        },
      };
    } catch (err) {
      return mutationError('reordering element', err);
    }
  },
});

// ============================================
// sort_elements tool
// ============================================

interface FolderOrder {
  parentId: string | null;
  elementIds: string[];
}

/** The children of each folder in `before` that come in another order in `after`. */
function changedOrders(before: Element[], after: Element[]): FolderOrder[] {
  const childrenIn = (elements: Element[]) => {
    const children = new Map<string | null, string[]>();
    for (const [index, element] of elements.entries()) {
      const parentId = findParentByPosition(elements, index)?.id ?? null;
      const siblings = children.get(parentId) ?? [];
      children.set(parentId, [...siblings, element.id]);
    }
    return children;
  };
  const sorted = childrenIn(after);
  return [...childrenIn(before)]
    .filter(([parentId, ids]) => ids.some((id, i) => sorted.get(parentId)?.[i] !== id))
    .map(([parentId, elementIds]) => ({ parentId, elementIds }));
}

registerTool({
  tool: {
    name: 'sort_elements',
    title: 'Sort Elements',
    annotations: IDEMPOTENT_WRITE_TOOL,
    description: `Sort children of a folder alphabetically or by type.

This properly handles positional hierarchy - subtrees move with their parents.
It replaces the order people have made by hand. The result names the order from before (previousOrder), folder by folder, which reorder_element can put back.`,
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        parentId: {
          type: 'string',
          description:
            'ID of the parent folder to sort children of. Use null or empty for root level.',
        },
        sortBy: {
          type: 'string',
          enum: ['name', 'type', 'type-then-name'],
          description:
            'How to sort: "name" (alphabetically), "type" (folders first, then by type), "type-then-name" (by type, then alphabetically within type). Default: "name"',
        },
        descending: {
          type: 'boolean',
          description: 'Sort in descending order (Z-A). Default: false',
        },
        foldersFirst: {
          type: 'boolean',
          description: 'Always put folders at the top. Default: true',
        },
        recursive: {
          type: 'boolean',
          description: 'Also sort all descendant folders. Default: false',
        },
      },
      required: ['project'],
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
    const { username, slug } = result.project;

    const parentId = (args.parentId as string | undefined) || null;
    const sortBy = (args.sortBy as string | undefined) ?? 'name';
    const descending = args.descending === true;
    const foldersFirst = args.foldersFirst !== false; // Default true
    const recursive = args.recursive === true;

    try {
      // Type order for sorting
      const typeOrder: Record<string, number> = {
        FOLDER: 0,
        ITEM: 1,
        WORLDBUILDING: 2,
      };

      // Sort function
      const compareFn = (a: Element, b: Element): number => {
        // Folders first (if enabled)
        if (foldersFirst) {
          if (a.type === 'FOLDER' && b.type !== 'FOLDER') return -1;
          if (a.type !== 'FOLDER' && b.type === 'FOLDER') return 1;
        }

        let result = 0;

        switch (sortBy) {
          case 'name':
            result = a.name.localeCompare(b.name);
            break;
          case 'type':
            result = (typeOrder[a.type] ?? 99) - (typeOrder[b.type] ?? 99);
            break;
          case 'type-then-name':
            result = (typeOrder[a.type] ?? 99) - (typeOrder[b.type] ?? 99);
            if (result === 0) {
              result = a.name.localeCompare(b.name);
            }
            break;
        }

        return descending ? -result : result;
      };

      const { parentName, previousOrder } = await runtimeChangeElements(
        ctx,
        username,
        slug,
        (current) => {
          validateMoveParent(current, parentId);
          const elements = sortChildren(current, parentId, compareFn, recursive);
          return {
            elements,
            result: {
              parentName: current.find((e) => e.id === parentId)?.name,
              previousOrder: changedOrders(current, elements),
            },
          };
        }
      );

      const sortDescription = `${sortBy}${descending ? ' (descending)' : ''}${foldersFirst ? ', folders first' : ''}`;
      const sorted = parentName === undefined ? 'the root level' : `"${parentName}"`;
      const undo =
        previousOrder.length > 0
          ? ` The order before was ${JSON.stringify(previousOrder)}.`
          : ' It was in that order already.';

      await activityService.record(db, {
        projectId: result.project.projectId,
        ...mcpActor(ctx),
        eventType: 'elements_reorganized',
        entityId: parentId,
        entityName: null,
        metadata: {
          action: 'sort_elements',
          sortBy,
          descending,
          foldersFirst,
          recursive,
        },
      });

      return {
        content: [
          {
            type: 'text',
            text: `Sorted ${sorted} by ${sortDescription}${recursive ? ' (recursive)' : ''}.${undo}`,
          },
        ],
        structuredContent: {
          success: true,
          parentId,
          sortBy,
          descending,
          foldersFirst,
          recursive,
          previousOrder,
        },
      };
    } catch (err) {
      return mutationError('sorting elements', err);
    }
  },
});

// ============================================
// update_worldbuilding tool
// ============================================

/**
 * The element's template, used to tell a template field named
 * `description`/`image` from the identity field and to find its relationship
 * fields. Null when the element has none; a failed read fails the update, so
 * relationship ids are never written into the map as plain values.
 */
function readElementSchema(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string
): Promise<unknown> {
  return runtimeGetElementSchema(ctx, username, slug, elementId);
}

/** The ids a relationship field should link, once checked. */
interface RelationshipFieldTarget {
  field: RelationshipFieldDefinition;
  value: string[];
}

/** What `update_worldbuilding` changed for one relationship field. */
interface RelationshipFieldChange extends RelationshipFieldTarget {
  add: string[];
  remove: Relationship[];
}

/**
 * Check the values given for relationship fields, as the element picker does
 * (`relationshipFieldLinkErrors`). Returns every problem found, so nothing is
 * written unless all of them pass.
 */
async function checkRelationshipFieldValues(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  values: Map<RelationshipFieldDefinition, unknown>
): Promise<{ targets: RelationshipFieldTarget[] } | { errors: string[] }> {
  const [elements, schemas] = await Promise.all([
    runtimeGetElements(ctx, username, slug),
    runtimeGetSchemas(ctx, username, slug).catch(() => []),
  ]);
  const byId = new Map(elements.map((e) => [e.id, e]));
  if (!byId.has(elementId)) return { errors: [`Element "${elementId}" not found.`] };
  const schemaName = (id: string) => schemas.find((schema) => schema.id === id)?.name;

  const errors: string[] = [];
  const targets: RelationshipFieldTarget[] = [];
  for (const [field, raw] of values) {
    const parsed = parseRelationshipFieldValue(field, raw);
    if ('error' in parsed) {
      errors.push(parsed.error);
      continue;
    }
    const fieldErrors = relationshipFieldLinkErrors(
      field,
      elementId,
      parsed.ids,
      (id) => byId.get(id),
      schemaName
    );
    if (fieldErrors.length > 0) errors.push(...fieldErrors);
    else targets.push({ field, value: parsed.ids });
  }
  return errors.length > 0 ? { errors } : { targets };
}

/**
 * Make each relationship field link exactly its target ids, as the app's
 * relationship field does (`planRelationshipFieldLinks`). The plan is made
 * on the shared document, in the transaction that applies it (on Workers by
 * the project Durable Object), so two updates of a single-valued field can't
 * both add a link. Then drop any copy of the fields' values an older MCP
 * write left in the worldbuilding map (the value is the relationships).
 */
async function applyRelationshipFieldChanges(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  targets: RelationshipFieldTarget[]
): Promise<RelationshipFieldChange[]> {
  const results = await runtimeReconcileRelationshipFields(
    ctx,
    username,
    slug,
    targets.map((target) => ({
      sourceElementId: elementId,
      relationshipTypeId: target.field.relationshipTypeId as string,
      desiredIds: target.value,
    }))
  );
  await runtimeDeleteWorldbuildingPaths(
    ctx,
    username,
    slug,
    elementId,
    targets.map((target) => target.field.key)
  );
  return targets.map((target, index) => ({
    ...target,
    add: (results[index]?.added ?? []).map((r) => r.targetElementId),
    remove: results[index]?.removed ?? [],
  }));
}

function describeRelationshipChange(change: RelationshipFieldChange): string {
  const parts: string[] = [];
  if (change.add.length > 0) parts.push(`linked ${change.add.join(', ')}`);
  if (change.remove.length > 0) {
    parts.push(`unlinked ${change.remove.map((r) => r.targetElementId).join(', ')}`);
  }
  return `${change.field.key}: ${parts.length > 0 ? parts.join('; ') : 'unchanged'}`;
}

registerTool({
  tool: {
    name: 'update_worldbuilding',
    title: 'Update Worldbuilding Data',
    annotations: IDEMPOTENT_WRITE_TOOL,
    description:
      'Update worldbuilding fields for a character, location, or other worldbuilding element. ' +
      'An element has two kinds of data: identity fields shared by every element ("description", "image", ' +
      'shown in the Identity panel) and the fields its template defines (keys from get_project_schemas). ' +
      'A bare key that the element\'s template defines always writes the template field, even "description". ' +
      'Prefix a key with "identity." or "worldbuilding." to choose explicitly. ' +
      'Nested template fields use their dotted key ("description.terrain"); an object value merges into the nested fields. ' +
      'A relationship field takes the element id, or an array of ids when the field is multiple, of the elements it links ' +
      '(null or [] clears it): the field then links exactly those, as in the app. Each link is a relationship of the ' +
      "field's relationshipTypeId from this element to the target, so it shows as a relationship and as a backlink on " +
      "the target; ids left out are unlinked. Targets must exist and use the field's targetSchemaId when it has one.",
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        elementId: {
          type: 'string',
          description: 'ID of the worldbuilding element to update',
        },
        fields: {
          type: 'object',
          description:
            'Key-value pairs of fields to update, keyed by template field key (e.g. "age", "occupation"). ' +
            'A key the template does not have, or a value of another type than the field (number, list, one of the options of a select), changes nothing and is reported; a list replaces the whole list. ' +
            'A dotted key is one field of a group ("personality.traits"); the group itself only takes an object with some of its fields, and keeps the others. ' +
            'A bare "description" or "image" writes the identity field unless the element\'s template defines a field with that key. ' +
            '"identity.description" / "identity.image" always write the identity field; "worldbuilding.<key>" always writes the template field. ' +
            'The image is the address of a picture, such as a media:// URL from list_project_media. ' +
            'Relationship fields take an element id or an array of element ids.',
          additionalProperties: true,
        },
      },
      required: ['project', 'elementId', 'fields'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.WRITE_WORLDBUILDING],
  async execute(
    ctx: McpContext,
    db: DatabaseInstance,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.WRITE_WORLDBUILDING);
    if ('error' in result) return result.error;
    const { username, slug } = result.project;

    const elementId = String(args.elementId);
    const fields = args.fields as Record<string, unknown> | undefined;

    if (!elementId) {
      return {
        content: [{ type: 'text', text: 'Error: elementId is required' }],
        isError: true,
      };
    }

    if (!fields || typeof fields !== 'object') {
      return {
        content: [{ type: 'text', text: 'Error: fields object is required' }],
        isError: true,
      };
    }

    try {
      const elements = await runtimeGetElements(ctx, username, slug);
      const { type } = elements[elementIndex(elements, elementId)];
      if (type !== 'WORLDBUILDING') {
        return toErrorResult(
          `Error: nothing was changed. Element "${elementId}" is type "${type}", and only WORLDBUILDING elements have fields.`
        );
      }

      const schema = await readElementSchema(ctx, username, slug, elementId);
      const routed = routeWorldbuildingFields(fields, schemaFieldKeys(schema));
      const identityUpdates = routed.identity;
      const { relationship: relationshipValues, rest } = splitRelationshipUpdates(
        routed.worldbuilding,
        relationshipFieldsOfSchema(schema)
      );
      const { values: worldbuildingUpdates, problems } = readTemplateFields(rest, schema);
      problems.push(...identityProblems(identityUpdates));
      if (problems.length > 0) {
        return toErrorResult(`Error: nothing was changed. ${problems.join(' ')}`);
      }

      // Check every relationship field before writing anything
      let relationshipTargets: RelationshipFieldTarget[] = [];
      if (relationshipValues.size > 0) {
        const checked = await checkRelationshipFieldValues(
          ctx,
          username,
          slug,
          elementId,
          relationshipValues
        );
        if ('errors' in checked) {
          return {
            content: [
              {
                type: 'text',
                text: `Error: nothing was changed. ${checked.errors.join(' ')}`,
              },
            ],
            isError: true,
          };
        }
        relationshipTargets = checked.targets;
      }

      // Both maps at once, or neither. lastModified is stamped (as the
      // frontend's save does) even when only identity fields changed
      await updateElementMaps(ctx, username, slug, elementId, {
        identity: identityUpdates,
        worldbuilding: { ...worldbuildingUpdates, lastModified: new Date().toISOString() },
      });

      const relationshipChanges =
        relationshipTargets.length > 0
          ? await applyRelationshipFieldChanges(ctx, username, slug, elementId, relationshipTargets)
          : [];

      const updatedFields = Object.keys(fields);
      const relationshipFields = Object.fromEntries(
        relationshipChanges.map((change) => [
          change.field.key,
          {
            relationshipTypeId: change.field.relationshipTypeId,
            value: change.value,
            linked: change.add,
            unlinked: change.remove.map((r) => r.targetElementId),
          },
        ])
      );

      await activityService.record(db, {
        projectId: result.project.projectId,
        ...mcpActor(ctx),
        eventType: 'worldbuilding_updated',
        entityId: elementId,
        entityName: null,
        metadata: {
          action: 'update_worldbuilding',
          updatedFields,
          ...(relationshipChanges.length > 0 ? { relationshipFields } : {}),
        },
      });

      const relationshipSummary =
        relationshipChanges.length > 0
          ? ` (${relationshipChanges.map(describeRelationshipChange).join('; ')})`
          : '';
      return {
        content: [
          {
            type: 'text',
            text: `Updated ${updatedFields.length} fields for element "${elementId}": ${updatedFields.join(', ')}${relationshipSummary}`,
          },
        ],
        structuredContent: {
          success: true,
          elementId,
          updatedFields,
          identityFields: Object.keys(identityUpdates),
          worldbuildingFields: Object.keys(worldbuildingUpdates),
          relationshipFields,
        },
      };
    } catch (err) {
      return mutationError('updating worldbuilding', err);
    }
  },
});

// ============================================
// update_document_content tool
// ============================================

/**
 * Replace the text of a document, or of a prose tab, and return the word count
 * it had, so the activity event records a real delta. The count of a document
 * is best effort: when it can't be read it is 0 and `reliable` is false, which
 * the event's metadata tells the activity feed and the stats widget.
 */
async function replaceProse(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  tabKey: string | null,
  xmlContent: string
): Promise<{ preWordCount: number; reliable: boolean }> {
  if (tabKey !== null) {
    const preWordCount = await replaceProseTab(ctx, username, slug, elementId, tabKey, xmlContent);
    return { preWordCount, reliable: true };
  }
  const before = await readPreUpdateWordCount(ctx, username, slug, elementId);
  await runtimeUpdateDocumentContent(ctx, username, slug, elementId, xmlContent);
  return before;
}

/**
 * The canonical XML of an assistant's text. In Markdown, `inkweld://` links
 * become `<elementRef>` nodes again.
 */
function proseInputToXml(content: string, format: 'prosemirror_xml' | 'markdown'): string {
  return format === 'markdown' ? markdownInputToXml(content) : content;
}

/**
 * Why `xml`, which was sent in `format`, must not replace an element's whole
 * text, or `null` when it may.
 */
async function checkReplacement(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  tabKey: string | null,
  xml: string,
  format: 'prosemirror_xml' | 'markdown'
): Promise<string | null> {
  const unreadable = describeUnreadableXml(xml);
  if (unreadable) return unreadable;
  // Spares reading the old text when nothing can be lost.
  if (format !== 'markdown' || xml === '') return null;
  const { blocks } = await openSectionedDocument(ctx, username, slug, elementId, tabKey);
  return describeReplaceLoss(blocks, format, xml.length);
}

registerTool({
  tool: {
    name: 'update_document_content',
    title: 'Update Document Content',
    annotations: IDEMPOTENT_WRITE_TOOL,
    description: `Replace the prose content of a document element, or of a worldbuilding element's prose tab (tabKey). Potentially destructive: the whole existing text is overwritten, so anything not in the new content is lost. For a change to part of a document, use update_document_section; call create_snapshot first if the old text may be needed. Supports two input formats:

- "prosemirror_xml" (default): Inkweld's canonical XML format. Use tags like <paragraph>, <heading level="1">, <blockquote>, <bullet_list><list_item>...</list_item></bullet_list>, <table><table_row><table_header>...</table_header></table_row></table>, etc.
  Example: <paragraph>Hello <bold>world</bold></paragraph>
  Table cells hold block content, so each one wraps its text in a <paragraph>; an optional align="left|center|right" attribute on a cell sets column alignment.
  Conversation documents (element metadata format="conversation") hold one <speech> per spoken line, with descriptions as <paragraph> and scene breaks as <horizontal_rule/>: <speech speakerName="Mara" speakerId="el-123" extension="os"><parenthetical>not turning</parenthetical><dialogue>Then fix it.</dialogue></speech>. speakerName is required; speakerId (a worldbuilding element id) and the <parenthetical> (how the line is said) are optional. extension is optional and must be exactly "os" (off-screen) or "vo" (voice-over). Markdown input cannot express <speech> or the story blocks below, so use prosemirror_xml for conversations; Markdown is refused in place of a text that has any.
  ${STORY_XML_HELP}
- "markdown": Standard CommonMark-style Markdown, plus GFM tables (including :--- / :---: / ---: column alignment). Lossy formatting (comments, text colors) can be expressed via inline <span data-mark="..."> elements. Element references use <code>[label](inkweld://username/slug/element/{id})</code> links.

The content replaces the entire document. To change one part of a long document, use update_document_section instead (get_document_outline lists the sections). Don't edit comment mark attributes to change a comment: resolved and messageCount are only a cache of the thread. Use reply_to_comment and resolve_comment.`,
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        elementId: {
          type: 'string',
          description:
            'ID of the document element to update, or of a worldbuilding element with tabKey',
        },
        tabKey: proseTabKeyProperty,
        content: {
          type: 'string',
          description:
            'The new document content. For "prosemirror_xml" format: Inkweld XML string. For "markdown" format: Markdown text.',
        },
        format: {
          type: 'string',
          enum: ['prosemirror_xml', 'markdown'],
          description:
            'Input format: "prosemirror_xml" (default) for canonical Inkweld XML, "markdown" for Markdown.',
        },
      },
      required: ['project', 'elementId', 'content'],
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
    const { username, slug } = result.project;

    const elementId = (typeof args.elementId === 'string' ? args.elementId : '').trim();
    if (typeof args.content !== 'string') {
      return {
        content: [{ type: 'text', text: 'Error: content must be a string' }],
        isError: true,
      };
    }
    const tab = readTabKey(args);
    if ('error' in tab) return toErrorResult(`Error: ${tab.error}`);
    const { tabKey } = tab;
    const tabInfo = tabKey === null ? {} : { tabKey };
    const content = args.content;
    // 'text' is not supported on the write side: callers can trivially
    // produce a single-paragraph XML / Markdown payload themselves, and
    // accepting plain text encouraged silent loss of structure.
    const format = ((args.format as string) ?? 'prosemirror_xml') as 'prosemirror_xml' | 'markdown';

    if (!elementId) {
      return {
        content: [{ type: 'text', text: 'Error: elementId is required' }],
        isError: true,
      };
    }

    if (format !== 'prosemirror_xml' && format !== 'markdown') {
      return {
        content: [
          {
            type: 'text',
            text: `Error: invalid format "${String(format)}". Use "prosemirror_xml" or "markdown".`,
          },
        ],
        isError: true,
      };
    }

    // Verify element exists
    const elements = await runtimeGetElements(ctx, username, slug);
    const element = elements.find((e) => e.id === elementId);

    if (!element) {
      return {
        content: [{ type: 'text', text: `Error: element "${elementId}" not found` }],
        isError: true,
      };
    }

    try {
      const problem = await checkWritableProse(ctx, username, slug, element, tabKey);
      if (problem) return toErrorResult(`Error: ${problem}`);

      const xmlContent = proseInputToXml(content, format);
      const refusal = await checkReplacement(
        ctx,
        username,
        slug,
        elementId,
        tabKey,
        xmlContent,
        format
      );
      if (refusal) return toErrorResult(`Error: ${refusal}`);

      const { preWordCount, reliable: preWordCountReliable } = await replaceProse(
        ctx,
        username,
        slug,
        elementId,
        tabKey,
        xmlContent
      );

      // Calculate word count from the new content
      const wordCount = countWords(xmlContentToText(xmlContent));
      const wordsDelta = wordCount - preWordCount;

      await activityService.recordOrCoalesceEdit(db, {
        projectId: result.project.projectId,
        ...mcpActor(ctx),
        entityId: elementId,
        entityName: element.name,
        wordsDelta,
        endWordCount: wordCount,
        durationMs: 0,
        metadata: {
          source: 'mcp',
          format,
          ...tabInfo,
          ...(preWordCountReliable ? {} : { previousWordCountEstimated: true }),
        },
      });

      return {
        content: [
          {
            type: 'text',
            text: `Updated content for "${element.name}" (${wordCount} words, ${signed(wordsDelta)} vs. previous)`,
          },
        ],
        structuredContent: {
          success: true,
          elementId,
          elementName: element.name,
          ...tabInfo,
          wordCount,
          previousWordCount: preWordCount,
          wordsDelta,
          format,
        },
      };
    } catch (err) {
      mcpMutLog.error('Error updating document content', err);
      const errorMessage = err instanceof Error ? err.message : String(err);
      return {
        content: [{ type: 'text', text: `Error updating document content: ${errorMessage}` }],
        isError: true,
      };
    }
  },
});

// ============================================
// create_relationship tool
// ============================================

/**
 * Why `type` can't link `source` to `target`; null when it can. The app's Add
 * relationship window keeps to the same rules: a worldbuilding element counts
 * by its template, any other by its type.
 */
function relationshipProblem(
  type: RelationshipType,
  source: Element,
  target: Element,
  relationships: readonly Relationship[]
): string | null {
  if (source.id === target.id) return 'an element cannot be related to itself';
  const kindOf = (element: Element) =>
    (element.type === 'WORLDBUILDING' && element.schemaId) || element.type;
  const ends = [
    { verb: 'start from', element: source, allowed: type.sourceEndpoint?.allowedSchemas ?? [] },
    { verb: 'point to', element: target, allowed: type.targetEndpoint?.allowedSchemas ?? [] },
  ];
  const wrong = ends.find(
    ({ element, allowed }) => allowed.length > 0 && !allowed.includes(kindOf(element))
  );
  if (wrong) {
    return `"${type.name}" relationships can only ${wrong.verb}: ${wrong.allowed.join(', ')}. "${wrong.element.id}" is ${kindOf(wrong.element)}`;
  }

  const max = type.targetEndpoint?.maxCount ?? 0;
  const incoming = relationships.filter(
    (r) => r.targetElementId === target.id && r.relationshipTypeId === type.id
  );
  return max > 0 && incoming.length >= max
    ? `"${target.id}" already has the most "${type.name}" relationships allowed (${max})`
    : null;
}

registerTool({
  tool: {
    name: 'create_relationship',
    title: 'Create Relationship',
    annotations: WRITE_TOOL,
    description:
      'Link two elements with one of the relationship types of the project: source, type, target (e.g., "Mara" is "Parent of" "Elara"). ' +
      'get_relationships_graph lists the types. The app shows no other ones, so a type or an element that the project does not have is refused.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        sourceId: {
          type: 'string',
          description: 'ID of the source element',
        },
        targetId: {
          type: 'string',
          description: 'ID of the target element',
        },
        type: {
          type: 'string',
          description:
            'Relationship type: its ID (e.g., "parent", "friend", "located-in") or its name, as get_relationships_graph lists them',
        },
        details: {
          type: 'string',
          description: 'Optional details about the relationship',
        },
      },
      required: ['project', 'sourceId', 'targetId', 'type'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.WRITE_WORLDBUILDING],
  async execute(
    ctx: McpContext,
    db: DatabaseInstance,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.WRITE_WORLDBUILDING);
    if ('error' in result) return result.error;
    const { username, slug } = result.project;

    const sourceId = String(args.sourceId);
    const targetId = String(args.targetId);
    const typeRef = String(args.type);
    const details = typeof args.details === 'string' ? args.details : undefined;

    if (!sourceId || !targetId || !typeRef) {
      return {
        content: [{ type: 'text', text: 'Error: sourceId, targetId, and type are required' }],
        isError: true,
      };
    }

    try {
      const [elements, types, relationships] = await Promise.all([
        runtimeGetElements(ctx, username, slug),
        runtimeGetRelationshipTypes(ctx, username, slug),
        runtimeGetRelationships(ctx, username, slug),
      ]);
      const type = resolveRow(types, typeRef, 'relationship type', 'get_relationships_graph');
      const existing = relationships.find(
        (r) =>
          r.sourceElementId === sourceId &&
          r.targetElementId === targetId &&
          r.relationshipTypeId === type.id
      );
      if (existing) {
        return {
          content: [
            {
              type: 'text',
              text: `There is a "${type.name}" relationship from ${sourceId} to ${targetId} already (${existing.id}); nothing was changed`,
            },
          ],
          structuredContent: { success: true, relationship: existing, alreadyExisted: true },
        };
      }
      const problem = relationshipProblem(
        type,
        elements[elementIndex(elements, sourceId)],
        elements[elementIndex(elements, targetId)],
        relationships
      );
      if (problem) return toErrorResult(`Error: ${problem}`);

      const now = new Date().toISOString();
      // Use the correct property names that match the frontend ElementRelationship interface
      const newRelationship: Relationship = {
        id: nanoid(),
        sourceElementId: sourceId,
        targetElementId: targetId,
        relationshipTypeId: type.id,
        note: details,
        createdAt: now,
        updatedAt: now,
      };

      await runtimeAddRelationship(ctx, username, slug, newRelationship);

      await activityService.record(db, {
        projectId: result.project.projectId,
        ...mcpActor(ctx),
        eventType: 'relationship_created',
        entityId: newRelationship.id,
        entityName: null,
        metadata: {
          sourceElementId: sourceId,
          targetElementId: targetId,
          relationshipType: type.id,
          note: details ?? null,
        },
      });

      return {
        content: [
          {
            type: 'text',
            text: `Created "${type.name}" relationship from ${sourceId} to ${targetId} with ID ${newRelationship.id}`,
          },
        ],
        structuredContent: {
          success: true,
          relationship: newRelationship,
        },
      };
    } catch (err) {
      return mutationError('creating relationship', err);
    }
  },
});

// ============================================
// delete_relationship tool
// ============================================

/**
 * Older `update_worldbuilding` calls stored a relationship field's ids in the
 * source element's worldbuilding map as well. Reads now derive the value from
 * the relationships, but once one of the field's relationships is deleted,
 * drop that copy so nothing (an export, a search) sees the old link.
 * Best effort: the relationship is already gone, so a failure is only logged.
 */
async function dropLegacyRelationshipFieldValue(
  ctx: McpContext,
  username: string,
  slug: string,
  relationship: Relationship
): Promise<void> {
  // Field-managed relationship types all carry this prefix
  // (RelationshipFieldService.stampRelationshipTypeId, schema-editing.ts).
  if (!relationship.relationshipTypeId?.startsWith('fieldrel-')) return;
  try {
    const schema = await runtimeGetElementSchema(ctx, username, slug, relationship.sourceElementId);
    const keys = relationshipFieldsOfSchema(schema)
      .filter((field) => field.relationshipTypeId === relationship.relationshipTypeId)
      .map((field) => field.key);
    await runtimeDeleteWorldbuildingPaths(ctx, username, slug, relationship.sourceElementId, keys);
  } catch (err) {
    mcpMutLog.warn('Could not clear the relationship field value of a deleted relationship', {
      relationshipId: relationship.id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

registerTool({
  tool: {
    name: 'delete_relationship',
    title: 'Delete Relationship',
    annotations: DESTRUCTIVE_TOOL,
    description: 'Delete a relationship between elements',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        relationshipId: {
          type: 'string',
          description: 'ID of the relationship to delete',
        },
      },
      required: ['project', 'relationshipId'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.WRITE_WORLDBUILDING],
  async execute(
    ctx: McpContext,
    db: DatabaseInstance,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.WRITE_WORLDBUILDING);
    if ('error' in result) return result.error;
    const { username, slug } = result.project;

    const relationshipId = String(args.relationshipId);

    if (!relationshipId) {
      return {
        content: [{ type: 'text', text: 'Error: relationshipId is required' }],
        isError: true,
      };
    }

    try {
      const relationships = await runtimeGetRelationships(ctx, username, slug);
      const index = relationships.findIndex((r) => r.id === relationshipId);

      if (index === -1) {
        return {
          content: [{ type: 'text', text: `Error: relationship "${relationshipId}" not found` }],
          isError: true,
        };
      }

      const removed = relationships[index];

      await runtimeApplyRelationshipChanges(ctx, username, slug, { removeIds: [relationshipId] });
      // A relationship field's value is its relationships, so the field no
      // longer lists the target; drop a stale copy an older write left too.
      await dropLegacyRelationshipFieldValue(ctx, username, slug, removed);

      await activityService.record(db, {
        projectId: result.project.projectId,
        ...mcpActor(ctx),
        eventType: 'relationship_deleted',
        entityId: relationshipId,
        entityName: null,
        metadata: {
          sourceElementId: removed.sourceElementId,
          targetElementId: removed.targetElementId,
          relationshipType: removed.relationshipTypeId,
        },
      });

      return {
        content: [
          {
            type: 'text',
            text: `Deleted relationship "${relationshipId}"`,
          },
        ],
        structuredContent: {
          success: true,
          deletedId: relationshipId,
        },
      };
    } catch (err) {
      mcpMutLog.error('Error deleting relationship', err);
      return {
        content: [{ type: 'text', text: `Error deleting relationship: ${err}` }],
        isError: true,
      };
    }
  },
});

// ============================================
// create_snapshot tool
// ============================================

registerTool({
  tool: {
    name: 'create_snapshot',
    title: 'Create Snapshot',
    annotations: WRITE_TOOL,
    description:
      'Create a snapshot of a document or worldbuilding element (fields and prose tabs, not canvases) to save its current state. Snapshots can be used to restore content or compare versions.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        elementId: {
          type: 'string',
          description: 'The ID of the document or worldbuilding element to snapshot',
        },
        name: {
          type: 'string',
          description: 'Name for the snapshot',
        },
        description: {
          type: 'string',
          description: 'Optional description of why this snapshot was created',
        },
      },
      required: ['project', 'elementId', 'name'],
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

    const elementId = typeof args.elementId === 'string' ? args.elementId : '';
    const name = typeof args.name === 'string' ? args.name : '';
    const description = typeof args.description === 'string' ? args.description : undefined;

    if (!elementId) {
      return {
        content: [{ type: 'text', text: 'Error: elementId is required' }],
        isError: true,
      };
    }

    if (!name) {
      return {
        content: [{ type: 'text', text: 'Error: name is required' }],
        isError: true,
      };
    }

    try {
      // Get element to verify it exists
      const elements = await runtimeGetElements(ctx, username, slug);
      const element = elements.find((e) => e.id === elementId);

      if (!element) {
        return {
          content: [{ type: 'text', text: `Error: element "${elementId}" not found` }],
          isError: true,
        };
      }

      // A canvas has no document to capture, so this would report success and
      // save nothing; an agent relying on it could not get its work back.
      if (element.type === 'CANVAS') {
        return toErrorResult(
          'Error: snapshots cover documents and worldbuilding, not canvases. To be able to reverse a canvas edit, keep the undo arguments edit_canvas returns.'
        );
      }

      if (element.type === VISUAL_NOVEL_ELEMENT_TYPE) {
        return toErrorResult(
          'Error: a visual novel holds only settings, which snapshots do not cover. Create a snapshot of each chapter document instead, and keep the config get_visual_novel returns.'
        );
      }

      // Get document content - we need to read ProseMirror content
      const docContent = await extractSnapshotContent(ctx, username, slug, elementId, element.type);

      if ('error' in docContent) {
        return {
          content: [{ type: 'text', text: docContent.error }],
          isError: true,
        };
      }

      const { xmlContent, wordCount, worldbuildingData } = docContent;
      const snapshotPayloadError = validateSnapshotPayloadForPersistence(
        element.type,
        elementId,
        xmlContent,
        worldbuildingData
      );
      if (snapshotPayloadError) {
        return toErrorResult(snapshotPayloadError);
      }

      // Create snapshot in database
      // Import dynamically to avoid circular dependency
      const { documentSnapshotService } = await import('../../services/document-snapshot.service');

      // Get userId from context (only available for OAuth auth)
      const userId = ctx.type === 'oauth' ? ctx.userId : 'mcp-api-key';

      const snapshot = await documentSnapshotService.create(db, {
        // Under the id that the editor uses for a chapter's own snapshots
        documentId: element.type === 'ITEM' ? `${username}:${slug}:${elementId}` : elementId,
        projectId,
        userId,
        name,
        description,
        xmlContent,
        worldbuildingData: worldbuildingData ?? undefined,
        wordCount,
        metadata: {
          createdBy: 'mcp',
          elementName: element.name,
          elementType: element.type,
        },
      });

      await activityService.record(db, {
        projectId,
        ...mcpActor(ctx),
        eventType: 'snapshot_created',
        entityId: snapshot.id,
        entityName: snapshot.name,
        metadata: {
          documentId: elementId,
          elementName: element.name,
          elementType: element.type,
          wordCount: snapshot.wordCount ?? null,
          source: 'mcp',
        },
      });

      return {
        content: [
          {
            type: 'text',
            text: `Created snapshot "${name}" for "${element.name}" (${wordCount} words)`,
          },
        ],
        structuredContent: {
          success: true,
          snapshotId: snapshot.id,
          elementId,
          elementName: element.name,
          wordCount,
          createdAt: new Date(snapshot.createdAt).toISOString(),
        },
      };
    } catch (err) {
      mcpMutLog.error('Error creating snapshot', err);
      return {
        content: [{ type: 'text', text: `Error creating snapshot: ${err}` }],
        isError: true,
      };
    }
  },
});

/**
 * Extract document content for a snapshot, handling Cloudflare vs Bun differences.
 */
function extractSnapshotContent(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  elementType: string
): Promise<
  | { xmlContent: string; wordCount: number; worldbuildingData: Record<string, unknown> | null }
  | { error: string }
> {
  if (isCloudflareWorkers(ctx)) {
    return extractSnapshotContentOnWorkers(ctx, username, slug, elementId, elementType);
  }

  return extractSnapshotContentOnBun(username, slug, elementId, elementType);
}

export function toErrorResult(text: string): McpToolResult {
  return {
    content: [{ type: 'text', text }],
    isError: true,
  };
}

export function validateSnapshotPayloadForPersistence(
  elementType: ElementType,
  elementId: string,
  xmlContent: string,
  worldbuildingData: Record<string, unknown> | null
): string | null {
  if (elementType === 'ITEM' && !xmlContent.trim()) {
    return `Error: failed to extract document content for snapshot of element "${elementId}"`;
  }

  if (elementType === 'WORLDBUILDING' && worldbuildingData === null) {
    return `Error: failed to extract worldbuilding data for snapshot of element "${elementId}"`;
  }

  return null;
}

async function extractSnapshotContentOnWorkers(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  elementType: string
): Promise<
  | { xmlContent: string; wordCount: number; worldbuildingData: Record<string, unknown> | null }
  | { error: string }
> {
  if (elementType === 'ITEM') {
    // A failed read throws, so what comes back is what the chapter holds.
    const { xmlContent, wordCount } = await runtimeGetDocumentContent(
      ctx,
      username,
      slug,
      elementId
    );
    return { xmlContent, wordCount, worldbuildingData: null };
  }

  const worldbuildingData = await readWorldbuildingDataFromWorkers(
    ctx,
    username,
    slug,
    elementId,
    elementType
  );

  if (worldbuildingData === null) {
    return {
      error:
        'Could not read worldbuilding data for snapshot on Cloudflare Workers. Snapshot creation was aborted.',
    };
  }

  return {
    xmlContent: '',
    wordCount: countSnapshotProseWords(worldbuildingData),
    worldbuildingData,
  };
}

/** The words in the prose tabs of an element's snapshot data. */
function countSnapshotProseWords(worldbuildingData: Record<string, unknown>): number {
  const tabs = (worldbuildingData[PROSE_TABS_SNAPSHOT_KEY] ?? {}) as Record<string, string>;
  return Object.values(tabs).reduce((sum, xml) => sum + countXmlWords(xml), 0);
}

async function readWorldbuildingDataFromWorkers(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  elementType: string
): Promise<Record<string, unknown> | null> {
  if (elementType !== 'WORLDBUILDING') return null;

  try {
    // A failed read throws, so an empty map here is an element with no data.
    return await getWorkerWorldbuildingData(ctx, username, slug, elementId);
  } catch (err: unknown) {
    mcpMutLog.warn('Could not get document content for snapshot', { error: String(err) });
    throw err;
  }
}

async function extractSnapshotContentOnBun(
  username: string,
  slug: string,
  elementId: string,
  elementType: string
): Promise<{
  xmlContent: string;
  wordCount: number;
  worldbuildingData: Record<string, unknown> | null;
}> {
  try {
    const { yjsService } = await import('../../services/yjs.service');
    const docContentId = `${username}:${slug}:${elementId}/`;
    const contentDoc = await yjsService.getDocument(docContentId);

    const xmlFragment = contentDoc.doc.getXmlFragment('prosemirror');
    const xmlContent = yjsFragmentToXml(xmlFragment);
    const wordCount = countDocumentWords(contentDoc.doc);
    const worldbuildingData =
      elementType === 'WORLDBUILDING'
        ? withProseTabs(contentDoc.doc.getMap('worldbuilding').toJSON(), contentDoc.doc)
        : null;

    return { xmlContent, wordCount, worldbuildingData };
  } catch (err: unknown) {
    mcpMutLog.warn('Could not get document content for snapshot', { error: String(err) });
    throw err;
  }
}

/** A change in words with its sign: `+12`, `-3`, `+0`. */
function signed(delta: number): string {
  return delta >= 0 ? `+${delta}` : `${delta}`;
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter((w) => w.length > 0).length;
}

/** The words of a document: its own text and that of its prose tabs. */
export function countDocumentWords(doc: ProseTabSource): number {
  const names = ['prosemirror', ...proseTabFragmentNames(doc)];
  return names.reduce(
    (words, name) => words + countWords(extractTextContent(doc.getXmlFragment(name))),
    0
  );
}

/**
 * Extract plain text from a Yjs XmlFragment
 */
interface XmlNodeLike {
  toString?: () => string;
  toArray?: () => unknown[];
}

export function extractTextContent(fragment: unknown): string {
  const parts: string[] = [];

  function traverse(value: unknown) {
    if (!value) return;
    const node = value as XmlNodeLike;
    if (typeof node.toString === 'function') {
      const text = node.toString();
      if (text && !text.startsWith('<')) {
        parts.push(text);
      }
    }
    if (typeof node.toArray === 'function') {
      for (const child of node.toArray()) {
        traverse(child);
      }
    }
  }

  traverse(fragment);
  return parts.join(' ').trim();
}
