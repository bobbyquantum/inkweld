/**
 * MCP Tools: Search
 *
 * Provides search functionality across project content.
 *
 * IMPORTANT: Inkweld uses a **positional hierarchy** model:
 * - Elements are stored in a flat array
 * - Parent-child relationships are determined by ARRAY POSITION + LEVEL
 * - Children must IMMEDIATELY FOLLOW their parent in the array
 * - The frontend finds parents by searching BACKWARDS for level - 1
 *
 * See tree-helpers.ts for detailed documentation on this model.
 */

import type { McpContext, McpToolResult, ActiveProjectContext } from '../mcp.types';
import { getProjectByKey, hasProjectPermission } from '../mcp.types';
import { registerTool } from '../mcp.handler';
import { MCP_PERMISSIONS } from '../mcp-permissions';
import { yjsService } from '../../services/yjs.service';
import {
  PLAN_TEXTS_MAP_KEY,
  proseFragmentName,
  uniqueRows,
  withPlanTexts,
} from '@inkweld/project-library';
import { decodeXmlEntities, yjsFragmentToXml } from '../../utils/xml-utils';
import { YjsWorkerService, rethrowDocumentReadError } from '../../services/yjs-worker.service';
import { getStorageService } from '../../services/storage.service';
import { projectService } from '../../services/project.service';
import { ELEMENT_TYPES, type Element } from '../../schemas/element.schemas';
import { buildVisualTree, treeToText } from './tree-helpers';
import {
  getProjectTags as runtimeGetProjectTags,
  getRelationships as runtimeGetRelationships,
  getRelationshipTypes as runtimeGetRelationshipTypes,
  getSchemas as runtimeGetSchemas,
  type Relationship,
  type RelationshipType,
} from './yjs-runtime';
import { resolveFilter } from './library-store';
import { withRelationshipFieldValues } from './worldbuilding-fields';
import { presentTag, tagsForElement } from './tag-store';
import {
  describeSection,
  findSection,
  sectionXml,
  type SectionAddress,
} from '@inkweld/prosemirror/xml';
import { canvasIdsInMetadata, canvasMetadataKey } from '@inkweld/canvas';
import { readProseTabs, type ProseTabSource } from '../../utils/prose-tabs';
import { logger } from '../../services/logger.service';
import { firstResultSequential } from '@inkweld/async';
import { mapWithConcurrency } from '../../utils/concurrency';
import {
  countXmlWords,
  openSectionedDocument,
  parseSectionAddress,
  sectionAddressProperties,
  xmlToMarkdownOutput,
} from './document-sections';
import { checkReadableProse, proseTabKeyProperty, readTabKey, tabsOfSchema } from './element-tabs';
import { READ_ONLY_TOOL } from '../tool-annotations';
import { ToolArgumentError } from '../tool-arguments';

const mcpSearchLog = logger.child('MCP-Search');

/**
 * Check if running on Cloudflare Workers (has DO bindings)
 */
function isCloudflareWorkers(ctx: McpContext): boolean {
  return !!ctx.env?.YJS_PROJECTS;
}

/**
 * Get the appropriate Yjs service based on runtime
 */
function getYjsService(ctx: McpContext): YjsWorkerService | typeof yjsService {
  if (isCloudflareWorkers(ctx) && ctx.authToken && ctx.env?.YJS_PROJECTS) {
    return new YjsWorkerService({
      env: { YJS_PROJECTS: ctx.env.YJS_PROJECTS },
      authToken: ctx.authToken,
    });
  }
  return yjsService;
}

/**
 * Property schema for project parameter (reused across all tools)
 */
const projectPropertySchema = {
  type: 'string',
  description: 'Project identifier in "username/slug" format (e.g., "alice/my-novel").',
} as const;

/**
 * Parse and validate the project parameter.
 * Returns the project context or an error result.
 */
export function parseProjectParam(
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
            text: 'Error: project parameter is required (format: "username/slug")',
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
            text: `Error: invalid project format "${projectStr}". Expected "username/slug"`,
          },
        ],
        isError: true,
      },
    };
  }

  const [username, slug] = parts;

  // Check if this project is in the user's grants
  const project = getProjectByKey(ctx, username, slug);
  if (!project) {
    return {
      error: {
        content: [
          {
            type: 'text',
            text: `Error: project "${projectStr}" not found in authorized projects. Call list_projects to see available project keys.`,
          },
        ],
        isError: true,
      },
    };
  }

  // Check permission for this project
  if (!hasProjectPermission(ctx, username, slug, permission)) {
    return {
      error: {
        content: [
          {
            type: 'text',
            text: `Error: permission "${permission}" not granted for project "${projectStr}"`,
          },
        ],
        isError: true,
      },
    };
  }

  return { project };
}

interface SearchResult {
  elementId: string;
  elementName: string;
  elementType: string;
  /** Template of a worldbuilding element. */
  schemaId?: string;
  schemaName?: string;
  matchedField?: string;
  matchedValue?: string;
  score: number;
}

/**
 * Get elements from Yjs (uses appropriate service based on runtime).
 * Throws on read failure so callers can distinguish "empty project" from "read error".
 */
function getElements(ctx: McpContext, username: string, slug: string): Promise<Element[]> {
  const service = getYjsService(ctx);
  return service.getElements(username, slug);
}

/** An element doc's worldbuilding and identity maps, its own schema copy (if any) and its prose tabs. */
interface WorldbuildingContent {
  worldbuilding: Record<string, unknown>;
  identity: Record<string, unknown>;
  schemaCopy: unknown;
  /** Inkweld XML by tab key, including tabs its template no longer has. */
  proseTabs: Record<string, string>;
}

/**
 * Worldbuilding content for several elements, aligned with
 * `elementIds` (`null` where a document could not be read on Bun). On Workers
 * the documents come from the project Durable Object in batched requests
 * rather than one request per element; a failed read throws there, as
 * {@link getWorldbuildingData} does.
 */
async function getWorldbuildingDataForElements(
  ctx: McpContext,
  username: string,
  slug: string,
  elementIds: string[]
): Promise<Array<WorldbuildingContent | null>> {
  const service = getYjsService(ctx);
  if (service instanceof YjsWorkerService) {
    const docs = await service.getElementDocuments(username, slug, elementIds);
    return elementIds.map((id) => {
      const doc = docs.get(id);
      return doc
        ? readWorldbuildingMaps(doc.doc)
        : { worldbuilding: {}, identity: {}, schemaCopy: null, proseTabs: {} };
    });
  }
  // Bun reads documents from local LevelDB; bounded so a large project does
  // not open every document at once.
  return mapWithConcurrency(elementIds, 8, (id) => getWorldbuildingData(ctx, username, slug, id));
}

/**
 * Plain-JSON copies of a document's `worldbuilding` and `identity` maps, and
 * its own schema copy (`schema.snapshot`) when that is a usable schema, with
 * the text of its prose tabs.
 */
function readWorldbuildingMaps(
  doc: ProseTabSource & {
    getMap: (name: string) => {
      forEach: (fn: (value: unknown, key: string) => void) => void;
      get: (key: string) => unknown;
    };
  }
): WorldbuildingContent {
  const worldbuilding: Record<string, unknown> = {};
  const identity: Record<string, unknown> = {};
  doc.getMap('worldbuilding').forEach((value: unknown, key: string) => {
    worldbuilding[key] = convertYjsValue(value);
  });
  doc.getMap('identity').forEach((value: unknown, key: string) => {
    identity[key] = convertYjsValue(value);
  });
  const snapshot = convertYjsValue(doc.getMap('schema').get('snapshot'));
  const schemaCopy =
    snapshot && typeof snapshot === 'object' && Array.isArray((snapshot as { tabs?: unknown }).tabs)
      ? snapshot
      : null;
  return { worldbuilding, identity, schemaCopy, proseTabs: readProseTabs(doc) };
}

async function getWorldbuildingData(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string
): Promise<WorldbuildingContent | null> {
  // Note: The trailing '/' is required because y-websocket appends it to the room URL
  const docId = `${username}:${slug}:${elementId}/`;

  try {
    const service = getYjsService(ctx);
    const sharedDoc = await service.getDocument(docId);
    return readWorldbuildingMaps(sharedDoc.doc);
  } catch (err) {
    rethrowDocumentReadError(err);
    return null;
  }
}

function convertYjsValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'object' && 'toJSON' in value && typeof value.toJSON === 'function') {
    return (value as { toJSON: () => unknown }).toJSON();
  }
  if (Array.isArray(value)) return value.map(convertYjsValue);
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      result[k] = convertYjsValue(v);
    }
    return result;
  }
  return value;
}

/**
 * The template an element renders with: its own copy, else the shared schema
 * its `schemaId` names (as `getElementSchema` in yjs-runtime resolves it).
 */
function schemaOfContent(
  content: WorldbuildingContent,
  sharedSchemas: ReadonlyArray<{ id: string }>
): unknown {
  if (content.schemaCopy) return content.schemaCopy;
  const schemaId = content.worldbuilding.schemaId;
  return typeof schemaId === 'string'
    ? (sharedSchemas.find((schema) => schema.id === schemaId) ?? null)
    : null;
}

/** Plain text of the prose tabs an element's template has, by tab key. */
function proseTabTexts(schema: unknown, content: WorldbuildingContent): Record<string, string> {
  return Object.fromEntries(
    tabsOfSchema(schema)
      .filter((tab) => tab.type === 'prose' && Object.hasOwn(content.proseTabs, tab.key))
      .map((tab) => [tab.key, extractTextFromXmlString(content.proseTabs[tab.key]).trim()])
  );
}

/** Longest prose tab text `get_element_full` includes; the rest is read by section. */
const MAX_TAB_TEXT_CHARS = 4000;

/** The prose tabs, with their text, and the canvas tabs of an element. */
function describeContentTabs(
  schema: unknown,
  content: WorldbuildingContent,
  username: string,
  slug: string
): Record<string, unknown>[] {
  return tabsOfSchema(schema)
    .filter((tab) => tab.type !== 'fields')
    .map((tab) => {
      if (tab.type !== 'prose') return { ...tab };
      const xml = Object.hasOwn(content.proseTabs, tab.key) ? content.proseTabs[tab.key] : '';
      const markdown = xml ? xmlToMarkdownOutput(xml, username, slug) : '';
      return {
        ...tab,
        wordCount: countXmlWords(xml),
        text: markdown.slice(0, MAX_TAB_TEXT_CHARS),
        ...(markdown.length > MAX_TAB_TEXT_CHARS ? { truncated: true } : {}),
      };
    });
}

/** An element's metadata without the canvas snapshots of its tabs, which can be huge. */
function metadataWithoutTabCanvases(element: Element): Element['metadata'] {
  if (element.type !== 'WORLDBUILDING' || !element.metadata) return element.metadata;
  const canvasKeys = new Set(
    canvasIdsInMetadata(element.id, element.metadata).map(canvasMetadataKey)
  );
  return Object.fromEntries(
    Object.entries(element.metadata).filter(([key]) => !canvasKeys.has(key))
  );
}

/**
 * Simple text matching with score
 */
function matchText(text: string, query: string): number {
  if (!text || !query) return 0;

  // Wildcard matches everything
  if (query === '*') return 1;

  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();

  // Exact match
  if (lowerText === lowerQuery) return 1;

  // Contains query
  if (lowerText.includes(lowerQuery)) return 0.8;

  // Word match
  const words = lowerQuery.split(/\s+/);
  const matchedWords = words.filter((w) => lowerText.includes(w));
  if (matchedWords.length > 0) {
    return 0.5 * (matchedWords.length / words.length);
  }

  return 0;
}

/**
 * Recursively search object for matching text
 */
function searchInObject(
  obj: Record<string, unknown>,
  query: string,
  prefix = ''
): Array<{ field: string; value: string; score: number }> {
  const results: Array<{ field: string; value: string; score: number }> = [];

  for (const [key, value] of Object.entries(obj)) {
    const fieldPath = prefix ? `${prefix}.${key}` : key;
    searchValue(results, value, query, fieldPath);
  }

  return results;
}

function searchValue(
  results: Array<{ field: string; value: string; score: number }>,
  value: unknown,
  query: string,
  fieldPath: string
): void {
  if (typeof value === 'string') {
    const score = matchText(value, query);
    if (score > 0) {
      results.push({ field: fieldPath, value, score });
    }
  } else if (Array.isArray(value)) {
    for (const item of value) {
      searchValue(results, item, query, fieldPath);
    }
  } else if (typeof value === 'object' && value !== null) {
    results.push(...searchInObject(value as Record<string, unknown>, query, fieldPath));
  }
}

// ============================================
// get_project_tree tool
// ============================================

registerTool({
  tool: {
    name: 'get_project_tree',
    title: 'Get Project Tree',
    annotations: READ_ONLY_TOOL,
    description: `Get the full hierarchical tree structure of the project elements.

UNDERSTANDING THE TREE STRUCTURE:
Inkweld uses POSITIONAL HIERARCHY - the flat array order determines parent-child relationships:
- Elements are stored in a flat array
- A child is any element that:
  1. Comes IMMEDIATELY AFTER its parent in the array
  2. Has level = parent.level + 1
  3. The subtree ends when an element with level <= parent.level is reached

Example array order:
  [0] Characters (level 0)      ← Parent folder
  [1] Elena (level 1)           ← Child of Characters  
  [2] Marcus (level 1)          ← Child of Characters
  [3] Locations (level 0)       ← New root (ends Characters subtree)
  [4] Tavern (level 1)          ← Child of Locations

The 'parentId' field is stored for convenience but the frontend
determines hierarchy by POSITION, not by parentId.`,
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        parentId: {
          type: 'string',
          description:
            'Optional: Get only the subtree under this element ID. Leave empty for full tree from root.',
        },
        maxDepth: {
          type: 'number',
          description: 'Maximum depth to traverse (default: unlimited)',
        },
      },
      required: ['project'],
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

    const parentId = typeof args.parentId === 'string' ? args.parentId : null;
    const maxDepth = args.maxDepth ? Number(args.maxDepth) : Infinity;

    const elements = await getElements(ctx, username, slug);

    // Build visual tree using positional hierarchy
    const fullTree = buildVisualTree(elements);

    // If parentId specified, find that subtree
    let tree = fullTree;
    if (parentId) {
      const findSubtree = (
        nodes: ReturnType<typeof buildVisualTree>
      ): ReturnType<typeof buildVisualTree> | null => {
        for (const node of nodes) {
          if (node.id === parentId) return node.children;
          const found = findSubtree(node.children);
          if (found) return found;
        }
        return null;
      };
      tree = findSubtree(fullTree) ?? [];
    }

    // Apply maxDepth
    const limitDepth = (
      nodes: ReturnType<typeof buildVisualTree>,
      currentDepth: number
    ): ReturnType<typeof buildVisualTree> => {
      if (currentDepth >= maxDepth) return nodes.map((n) => ({ ...n, children: [] }));
      return nodes.map((n) => ({
        ...n,
        children: limitDepth(n.children, currentDepth + 1),
      }));
    };

    if (maxDepth !== Infinity) {
      tree = limitDepth(tree, 0);
    }

    // Generate text representation
    const treeText = treeToText(elements);
    const totalCount = elements.length;

    return {
      content: [
        {
          type: 'text',
          text: `Project tree (${totalCount} elements total):\n\n${treeText || '(empty project)'}\n\nNote: Tree structure is determined by array position + level, not parentId.`,
        },
      ],
      structuredContent: {
        total: totalCount,
        tree,
      },
    };
  },
});

// ============================================
// search_elements tool
// ============================================

/**
 * The names of `rows` by id, and of each used id whose row is gone the id: an
 * entry outlives its template, and a search has to find it all the same.
 */
function namesById(
  rows: ReadonlyArray<{ id: string; name?: unknown }>,
  usedIds: ReadonlyArray<string | undefined>
): Map<string, string> {
  const names = new Map<string, string>();
  for (const id of usedIds) if (id) names.set(id, id);
  for (const { id, name } of rows) names.set(id, typeof name === 'string' ? name : id);
  return names;
}

/** `resolveFilter` for the names of `namesById`. */
function resolveNames(
  names: ReadonlyMap<string, string>,
  refs: string[],
  kind: string,
  listTool: string
): Set<string> {
  const rows = [...names].map(([id, name]) => ({ id, name }));
  return resolveFilter(rows, refs, kind, listTool);
}

/** What to search for. Without a word it is everything that the filters let through. */
function readQuery(query: unknown): string {
  return (typeof query === 'string' && query.trim()) || '*';
}

/** The template of a worldbuilding element; nothing for any other. */
function templateOf(
  { type, schemaId }: Element,
  templates: ReadonlyMap<string, string>
): Pick<SearchResult, 'schemaId' | 'schemaName'> {
  if (type !== 'WORLDBUILDING' || !schemaId) return {};
  return { schemaId, schemaName: templates.get(schemaId) };
}

registerTool({
  tool: {
    name: 'search_elements',
    title: 'Search Elements',
    annotations: READ_ONLY_TOOL,
    description:
      'Search for elements in the project by name, or list all of a kind (query "*"). Each result has its type, and worldbuilding elements their template.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        query: {
          type: 'string',
          description: 'Search query to match against element names. Use "*" to match all.',
        },
        types: {
          type: 'array',
          items: { type: 'string' },
          description: `Filter by element type (${ELEMENT_TYPES.join(', ')}; ITEM is a document) or by template, ID or name ("Character"), as get_project_schemas lists them`,
        },
        limit: {
          type: 'number',
          description: 'Maximum number of results (default: 20)',
        },
      },
      required: ['project', 'query'],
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

    const query = readQuery(args.query);
    const types = (args.types as string[] | undefined) ?? [];
    const limit = Math.min(Number(args.limit) || 20, 100);

    const [elements, schemas] = await Promise.all([
      getElements(ctx, username, slug),
      runtimeGetSchemas(ctx, username, slug),
    ]);
    const templates = namesById(
      schemas,
      elements.map((e) => e.schemaId)
    );
    const kinds = resolveNames(
      new Map([...ELEMENT_TYPES.map((type) => [type, type] as const), ...templates]),
      types,
      'element type or template',
      'get_project_schemas'
    );

    // Filter and score
    const results: SearchResult[] = [];

    for (const elem of elements) {
      const { schemaId, schemaName } = templateOf(elem, templates);
      if (kinds.size > 0 && !kinds.has(elem.type) && !(schemaId && kinds.has(schemaId))) {
        continue;
      }

      const score = matchText(elem.name, query);
      if (score > 0) {
        results.push({
          elementId: elem.id,
          elementName: elem.name,
          elementType: elem.type,
          schemaId,
          schemaName,
          score,
        });
      }
    }

    // Sort by score and limit
    results.sort((a, b) => b.score - a.score);
    const topResults = results.slice(0, limit);

    const filterSuffix = types.length > 0 ? ` (filtered by: ${types.join(', ')})` : '';
    const matchedLines = topResults
      .map((r) => `- ${r.elementName} (${r.schemaName ?? r.elementType})`)
      .join('\n');
    const namesText = topResults.length > 0 ? `\n\n${matchedLines}` : '';
    return {
      content: [
        {
          type: 'text',
          text: `Found ${results.length} elements matching "${query}"${filterSuffix}${namesText}`,
        },
      ],
      structuredContent: {
        total: results.length,
        results: topResults,
      },
    };
  },
});

// ============================================
/** Longest excerpt of a matching value in a search result. */
const EXCERPT_CHARS = 200;

/** The part of a value to show for a match: its start, or where the query is in a long one. */
function excerptAround(value: string, query: string): string {
  const at = value.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0 || at + query.length <= EXCERPT_CHARS) return value.substring(0, EXCERPT_CHARS);
  const start = Math.max(0, at - Math.floor(EXCERPT_CHARS / 4));
  return `…${value.substring(start, start + EXCERPT_CHARS)}`;
}

/**
 * Collect search matches for a single element's worldbuilding data.
 */
function collectElementMatches(
  results: SearchResult[],
  elem: Element,
  template: Pick<SearchResult, 'schemaId' | 'schemaName'>,
  data: Record<string, unknown>,
  query: string,
  fields: string[],
  includeFullContent: boolean
): void {
  const nameScore = matchText(elem.name, query);
  if (nameScore > 0) {
    results.push({
      elementId: elem.id,
      elementName: elem.name,
      elementType: elem.type,
      ...template,
      matchedField: 'name',
      matchedValue: elem.name,
      score: nameScore,
    });
  }

  const matches = searchInObject(data, query);
  const filteredMatches =
    fields.length > 0 ? matches.filter((m) => fields.some((f) => m.field.includes(f))) : matches;

  for (const match of filteredMatches) {
    results.push({
      elementId: elem.id,
      elementName: elem.name,
      elementType: elem.type,
      ...template,
      matchedField: match.field,
      matchedValue: includeFullContent ? match.value : excerptAround(match.value, query),
      score: match.score,
    });
  }
}

// ============================================
// search_worldbuilding tool
// ============================================

/** The highest scoring result of each element, in first-seen order. */
function bestResultPerElement<T extends SearchResult>(results: T[]): T[] {
  const best = new Map<string, T>();
  for (const result of results) {
    const existing = best.get(result.elementId);
    if (!existing || result.score > existing.score) best.set(result.elementId, result);
  }
  return [...best.values()];
}

registerTool({
  tool: {
    name: 'search_worldbuilding',
    title: 'Search Worldbuilding',
    annotations: READ_ONLY_TOOL,
    description:
      'Search across all worldbuilding content (characters, locations, items, etc.), including the text of prose tabs, which matches as field prose.<tabKey>. Set includeFullContent=true to get complete worldbuilding data.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        query: {
          type: 'string',
          description: 'Search query to match against worldbuilding data. Use "*" to match all.',
        },
        schemaTypes: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Filter by template, ID (e.g., "character-v1") or name ("Character"), as get_project_schemas lists them',
        },
        fields: {
          type: 'array',
          items: { type: 'string' },
          description: 'Specific fields to search in (e.g., backstory, description)',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of results (default: 10)',
        },
        includeFullContent: {
          type: 'boolean',
          description: 'Include full worldbuilding data for each result (default: false)',
        },
      },
      required: ['project', 'query'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.READ_WORLDBUILDING],
  async execute(
    ctx: McpContext,
    _db: unknown,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.READ_WORLDBUILDING);
    if ('error' in result) return result.error;
    const { username, slug } = result.project;

    const query = readQuery(args.query);
    const schemaTypes = (args.schemaTypes as string[] | undefined) ?? [];
    const fields = (args.fields as string[] | undefined) ?? [];
    const limit = Math.min(Number(args.limit) || 10, 50);
    const includeFullContent = Boolean(args.includeFullContent);

    const [elements, sharedSchemas] = await Promise.all([
      getElements(ctx, username, slug),
      runtimeGetSchemas(ctx, username, slug),
    ]);
    const templates = namesById(
      sharedSchemas,
      elements.map((e) => e.schemaId)
    );
    const wanted = resolveNames(templates, schemaTypes, 'template', 'get_project_schemas');
    const wbElements = elements.filter(
      (e) =>
        e.type === 'WORLDBUILDING' && (wanted.size === 0 || (e.schemaId && wanted.has(e.schemaId)))
    );

    interface EnrichedResult extends SearchResult {
      worldbuildingData?: Record<string, unknown>;
    }

    const results: EnrichedResult[] = [];
    const elementDataCache = new Map<string, Record<string, unknown>>();

    // Load every element's data, then process in element order (ties in
    // score are resolved by first-seen order below).
    const wbData = await getWorldbuildingDataForElements(
      ctx,
      username,
      slug,
      wbElements.map((elem) => elem.id)
    );
    // Relationship fields read their value from the relationships store
    const relationships =
      wbElements.length > 0 ? await runtimeGetRelationships(ctx, username, slug) : [];
    const elementIds = new Set(elements.map((e) => e.id));

    for (const [index, elem] of wbElements.entries()) {
      const content = wbData[index];
      if (!content) continue;
      const schema = schemaOfContent(content, sharedSchemas);
      const prose = proseTabTexts(schema, content);
      const data = {
        worldbuilding: withRelationshipFieldValues(
          content.worldbuilding,
          schema,
          elem.id,
          relationships,
          (id) => elementIds.has(id)
        ),
        identity: content.identity,
        ...(Object.keys(prose).length > 0 ? { prose } : {}),
      };

      if (includeFullContent) {
        elementDataCache.set(elem.id, data);
      }

      const template = templateOf(elem, templates);
      collectElementMatches(results, elem, template, data, query, fields, includeFullContent);
    }

    // Best match of each element, best first
    const matches = bestResultPerElement(results).sort((a, b) => b.score - a.score);
    const sortedResults = matches.slice(0, limit);

    // Add full worldbuilding data if requested
    if (includeFullContent) {
      for (const result of sortedResults) {
        result.worldbuildingData = elementDataCache.get(result.elementId);
      }
    }

    return {
      content: [
        {
          type: 'text',
          text: `Found ${matches.length} worldbuilding entries matching "${query}"${includeFullContent ? ' (with full content)' : ''}`,
        },
      ],
      structuredContent: {
        total: matches.length,
        results: sortedResults,
      },
    };
  },
});

// ============================================
// search_relationships tool
// ============================================

/** Whether a relationship links the element in this direction: as its source, its target or both. */
function links(relationship: Relationship, elementId: string, direction: string): boolean {
  const isSource = direction !== 'target' && relationship.sourceElementId === elementId;
  return isSource || (direction !== 'source' && relationship.targetElementId === elementId);
}

registerTool({
  tool: {
    name: 'search_relationships',
    title: 'Search Relationships',
    annotations: READ_ONLY_TOOL,
    description:
      'Find elements connected to a specific element through relationships, optionally of one type',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        elementId: {
          type: 'string',
          description: 'The element ID to find relationships for',
        },
        relationshipType: {
          type: 'string',
          description:
            'Filter by relationship type, ID (e.g., "parent") or name ("Parent of"), as get_relationships_graph lists them',
        },
        direction: {
          type: 'string',
          enum: ['source', 'target', 'both'],
          description: 'Relationship direction (default: both)',
        },
      },
      required: ['project', 'elementId'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.READ_WORLDBUILDING],
  async execute(
    ctx: McpContext,
    _db: unknown,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.READ_WORLDBUILDING);
    if ('error' in result) return result.error;
    const { username, slug } = result.project;

    const elementId = String(args.elementId);
    const relationshipType = args.relationshipType as string | undefined;
    const direction = (args.direction as string) || 'both';

    // Runtime-aware helpers (work on both Bun and Cloudflare)
    const [elements, allRelationships, types] = await Promise.all([
      getElements(ctx, username, slug),
      runtimeGetRelationships(ctx, username, slug),
      runtimeGetRelationshipTypes(ctx, username, slug),
    ]);
    const typeNames = namesById(
      types,
      allRelationships.map((r) => r.relationshipTypeId)
    );
    const wanted = resolveNames(
      typeNames,
      relationshipType ? [relationshipType] : [],
      'relationship type',
      'get_relationships_graph'
    );
    const matching = allRelationships.filter(
      (r) =>
        (wanted.size === 0 || wanted.has(r.relationshipTypeId)) && links(r, elementId, direction)
    );

    const elementMap = new Map(elements.map((e) => [e.id, e]));
    if (matching.length === 0 && !elementMap.has(elementId)) {
      throw new ToolArgumentError(
        `There is no element "${elementId}" in this project. search_elements finds the ID of an element by its name.`
      );
    }

    const enriched = matching.map((r) => ({
      ...r,
      relationshipType: typeNames.get(r.relationshipTypeId),
      sourceName: elementMap.get(r.sourceElementId)?.name ?? 'Unknown',
      sourceType: elementMap.get(r.sourceElementId)?.type ?? 'Unknown',
      targetName: elementMap.get(r.targetElementId)?.name ?? 'Unknown',
      targetType: elementMap.get(r.targetElementId)?.type ?? 'Unknown',
    }));

    return {
      content: [
        {
          type: 'text',
          text: `Found ${matching.length} relationships for element ${elementId}`,
        },
      ],
      structuredContent: {
        elementId,
        total: matching.length,
        relationships: enriched,
      },
    };
  },
});

async function fetchWorldbuildingContent(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  identityData: Record<string, unknown> | null,
  relationships: readonly Relationship[],
  elementExists: (id: string) => boolean
): Promise<{
  worldbuildingData: Record<string, unknown> | null;
  identityData: Record<string, unknown> | null;
  tabs: Record<string, unknown>[];
}> {
  let worldbuildingData: Record<string, unknown> | null = null;
  let tabs: Record<string, unknown>[] = [];
  const data = await getWorldbuildingData(ctx, username, slug, elementId);
  if (data) {
    // Relationship fields read their value from the relationships store; the
    // shared schemas are only needed when the element has no schema copy.
    const schema = schemaOfContent(
      data,
      data.schemaCopy ? [] : await runtimeGetSchemas(ctx, username, slug)
    );
    worldbuildingData = withRelationshipFieldValues(
      data.worldbuilding,
      schema,
      elementId,
      relationships,
      elementExists
    );
    tabs = describeContentTabs(schema, data, username, slug);
    identityData = Object.keys(data.identity).length > 0 ? data.identity : null;
  }

  if (!identityData?.image) {
    identityData = await probeElementImage(ctx, username, slug, elementId, identityData);
  }

  return { worldbuildingData, identityData, tabs };
}

async function probeElementImage(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  identityData: Record<string, unknown> | null
): Promise<Record<string, unknown> | null> {
  try {
    const storageBinding = ctx.env?.STORAGE as Parameters<typeof getStorageService>[0] | undefined;
    const storageService = getStorageService(storageBinding);
    // Sequential: probe png before jpg and stop at the first hit.
    const imageFilename = await firstResultSequential(['png', 'jpg'], async (ext) => {
      const candidate = `element-${elementId}.${ext}`;
      return (await storageService.projectFileExists(username, slug, candidate))
        ? candidate
        : undefined;
    });
    if (imageFilename) {
      identityData ??= {};
      identityData.image = `media://${imageFilename}`;
    }
  } catch {
    // Storage probe failed, skip — not critical
  }
  return identityData;
}

async function fetchElementRelationships(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string
): Promise<Relationship[]> {
  try {
    const allRelationships = await runtimeGetRelationships(ctx, username, slug);
    return allRelationships
      .filter((r) => r.sourceElementId === elementId || r.targetElementId === elementId)
      .map((r) => ({ ...r }));
  } catch (err) {
    rethrowDocumentReadError(err);
    return [];
  }
}

async function fetchElementTags(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string
): Promise<Array<Record<string, unknown>>> {
  // A failed read fails the call: an empty list would claim the element has no tags.
  const { definitions, assignments } = await runtimeGetProjectTags(ctx, username, slug);
  return tagsForElement(definitions, assignments, elementId).map(presentTag);
}

function buildElementPath(
  elements: Array<{ id: string; name: string; parentId: string | null }>,
  element: { parentId: string | null }
): string[] {
  const elementMap = new Map(elements.map((e) => [e.id, e]));
  const path: string[] = [];
  let current = element;
  while (current.parentId) {
    const parent = elementMap.get(current.parentId);
    if (!parent) break;
    path.unshift(parent.name);
    current = parent;
  }
  return path;
}

// ============================================
// get_element_full tool
// ============================================

registerTool({
  tool: {
    name: 'get_element_full',
    title: 'Get Element Full',
    annotations: READ_ONLY_TOOL,
    description:
      'Get complete element data including all worldbuilding content, relationships, and metadata. Use this to retrieve all data about a specific character, location, or other worldbuilding element. tabs lists its prose tabs, with their text in Markdown, and its canvas tabs: pass a tab key as tabKey to get_document_content and the other document tools (for a long text, which is truncated here), or to get_canvas and the other canvas tools.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        elementId: {
          type: 'string',
          description: 'The ID of the element to retrieve',
        },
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

    const elementId = typeof args.elementId === 'string' ? args.elementId : '';
    if (!elementId) {
      return {
        content: [{ type: 'text', text: 'Error: elementId is required' }],
        isError: true,
      };
    }

    const elements = await getElements(ctx, username, slug);
    const element = elements.find((e) => e.id === elementId);

    if (!element) {
      return {
        content: [{ type: 'text', text: `Error: element "${elementId}" not found` }],
        isError: true,
      };
    }

    // Get relationships for this element using the runtime-aware helper
    const relationships = await fetchElementRelationships(ctx, username, slug, elementId);

    // Get worldbuilding data if applicable
    let worldbuildingData: Record<string, unknown> | null = null;
    let identityData: Record<string, unknown> | null = null;
    let tabs: Record<string, unknown>[] = [];
    if (element.type === 'WORLDBUILDING') {
      const elementIds = new Set(elements.map((e) => e.id));
      ({ worldbuildingData, identityData, tabs } = await fetchWorldbuildingContent(
        ctx,
        username,
        slug,
        elementId,
        identityData,
        relationships,
        (id) => elementIds.has(id)
      ));
    }

    // Build parent path
    const path = buildElementPath(elements, element);

    // The element's tags, as the app shows them (see list_tags / tag_element)
    const tags = await fetchElementTags(ctx, username, slug, elementId);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              element: {
                id: element.id,
                name: element.name,
                type: element.type,
                schemaId: element.schemaId,
                level: element.level,
                path: path.length > 0 ? path.join(' > ') : null,
                metadata: metadataWithoutTabCanvases(element),
                tags,
              },
              worldbuilding: worldbuildingData,
              ...(tabs.length > 0 ? { tabs } : {}),
              identity: identityData,
              relationships: relationships.length > 0 ? relationships : null,
            },
            null,
            2
          ),
        },
      ],
    };
  },
});

// ============================================
// get_document_content tool
// ============================================

const DOCUMENT_FORMATS = ['prosemirror_xml', 'markdown', 'text'] as const;
type DocumentFormat = (typeof DOCUMENT_FORMATS)[number];

/**
 * The format asked for; the canonical, lossless XML when none is. MCP runtimes
 * don't always enforce input schemas, so it is validated here too.
 */
function readDocumentFormat(
  args: Record<string, unknown>
): { format: DocumentFormat } | { error: string } {
  const raw = typeof args.format === 'string' && args.format ? args.format : 'prosemirror_xml';
  const format = DOCUMENT_FORMATS.find((allowed) => allowed === raw);
  return format
    ? { format }
    : { error: `invalid format "${raw}". Expected one of ${DOCUMENT_FORMATS.join(', ')}.` };
}

/** What a reply says it holds the text of. */
function proseIdentity(element: { id: string; name: string }, tabKey: string | null) {
  return {
    elementId: element.id,
    elementName: element.name,
    ...(tabKey === null ? {} : { tabKey }),
  };
}

registerTool({
  tool: {
    name: 'get_document_content',
    title: 'Get Document Content',
    annotations: READ_ONLY_TOOL,
    description:
      'Get the prose content of a document element, or of a worldbuilding element\'s prose tab (tabKey). Defaults to ProseMirror XML, the canonical Inkweld format. Use "markdown" for a human-friendly round-trippable form (lossy marks like comments and colors are preserved as inline HTML spans). A comment mark only caches a short preview of its thread; read comments with list_comments. Use "text" for plain text without structure. Pass section or sectionIndex to read one section (a heading and everything under it, see get_document_outline) instead of the whole document; update_document_section with operation "replace" accepts the result back.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        elementId: {
          type: 'string',
          description: 'The ID of the document element, or of a worldbuilding element with tabKey',
        },
        tabKey: proseTabKeyProperty,
        format: {
          type: 'string',
          enum: ['prosemirror_xml', 'markdown', 'text'],
          description:
            'Output format: "prosemirror_xml" (default) for the canonical XML representation, "markdown" for round-trippable Markdown, "text" for plain text.',
        },
        ...sectionAddressProperties,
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

    const elementId = typeof args.elementId === 'string' ? args.elementId : '';
    const requestedFormat = readDocumentFormat(args);
    if ('error' in requestedFormat) {
      return {
        content: [{ type: 'text', text: `Error: ${requestedFormat.error}` }],
        isError: true,
      };
    }
    const { format } = requestedFormat;

    if (!elementId) {
      return {
        content: [{ type: 'text', text: 'Error: elementId is required' }],
        isError: true,
      };
    }

    const sectionAddress = parseSectionAddress(args);
    if ('error' in sectionAddress) {
      return { content: [{ type: 'text', text: `Error: ${sectionAddress.error}` }], isError: true };
    }

    const tab = readTabKey(args);
    if ('error' in tab) {
      return { content: [{ type: 'text', text: `Error: ${tab.error}` }], isError: true };
    }
    const { tabKey } = tab;

    // Verify element exists
    const elements = await getElements(ctx, username, slug);
    const element = elements.find((e) => e.id === elementId);

    if (!element) {
      return {
        content: [{ type: 'text', text: `Error: element "${elementId}" not found` }],
        isError: true,
      };
    }

    const problem = await checkReadableProse(ctx, username, slug, element, tabKey);
    if (problem) {
      return { content: [{ type: 'text', text: `Error: ${problem}` }], isError: true };
    }
    const identity = proseIdentity(element, tabKey);

    if (sectionAddress.address) {
      return readDocumentSection(
        ctx,
        result.project,
        identity,
        tabKey,
        sectionAddress.address,
        format
      );
    }

    // Get document content from Yjs
    const documentId = `${username}:${slug}:${elementId}`;
    try {
      const service = getYjsService(ctx);
      const sharedDoc = await service.getDocument(`${documentId}/`);

      // ProseMirror content is stored in an XmlFragment
      const doc = sharedDoc.doc;
      const xmlFragment = doc.getXmlFragment(proseFragmentName({ documentId, tabKey }));

      if (!xmlFragment) {
        return {
          content: [
            {
              type: 'text',
              text: '(empty document - no content found)',
            },
          ],
          structuredContent: {
            ...identity,
            format,
            content: '',
          },
        };
      }

      const xmlString = yjsFragmentToXml(xmlFragment);

      if (format === 'prosemirror_xml') {
        return {
          content: [{ type: 'text', text: xmlString }],
          structuredContent: {
            ...identity,
            format: 'prosemirror_xml',
            content: xmlString,
          },
        };
      }

      if (format === 'markdown') {
        const markdown = xmlToMarkdownOutput(xmlString, username, slug);
        return {
          content: [{ type: 'text', text: markdown }],
          structuredContent: {
            ...identity,
            format: 'markdown',
            content: markdown,
          },
        };
      }

      // Extract text content - works with both real XmlFragment and our wrapper
      // On CF Workers, we get a string wrapper, so we parse the XML to extract text
      const textContent = isCloudflareWorkers(ctx)
        ? extractTextFromXmlString(xmlString)
        : extractTextFromXmlFragment(xmlFragment);

      return {
        content: [
          {
            type: 'text',
            text: textContent || '(empty document)',
          },
        ],
        structuredContent: {
          ...identity,
          format: 'text',
          wordCount: textContent.split(/\s+/).filter((w) => w.length > 0).length,
          content: textContent,
        },
      };
    } catch (err) {
      rethrowDocumentReadError(err);
      mcpSearchLog.error('Error getting document content', err);
      return {
        content: [{ type: 'text', text: 'Error: could not retrieve document content' }],
        isError: true,
      };
    }
  },
});

/** get_document_content for one section: the heading and everything under it. */
async function readDocumentSection(
  ctx: McpContext,
  project: ActiveProjectContext,
  identity: { elementId: string; elementName: string; tabKey?: string },
  tabKey: string | null,
  address: SectionAddress,
  format: 'prosemirror_xml' | 'markdown' | 'text'
): Promise<McpToolResult> {
  const { username, slug } = project;
  try {
    const { blocks, sections } = await openSectionedDocument(
      ctx,
      username,
      slug,
      identity.elementId,
      tabKey
    );
    const lookup = findSection(sections, address);
    if ('error' in lookup) {
      return { content: [{ type: 'text', text: `Error: ${lookup.error}` }], isError: true };
    }
    const { section } = lookup;
    const xml = sectionXml(blocks, section);

    let content = xml;
    if (format === 'markdown') content = xmlToMarkdownOutput(xml, username, slug);
    else if (format === 'text') content = extractTextFromXmlString(xml);

    return {
      content: [{ type: 'text', text: content || `(${describeSection(section)} is empty)` }],
      structuredContent: {
        ...identity,
        format,
        section: {
          index: section.index,
          level: section.level,
          heading: section.index === 0 ? null : section.heading,
          path: section.path.join(' > '),
          blockCount: section.end - section.start,
        },
        content,
      },
    };
  } catch (err) {
    rethrowDocumentReadError(err);
    mcpSearchLog.error('Error getting document section', err);
    return {
      content: [{ type: 'text', text: 'Error: could not retrieve document content' }],
      isError: true,
    };
  }
}

/**
 * Extract plain text from a Yjs XmlFragment (ProseMirror content)
 */
interface XmlNodeLike {
  nodeType?: number;
  toString?: () => string;
  _content?: unknown;
  content?: unknown;
  toArray?: () => unknown[];
}

function extractTextFromXmlFragment(fragment: unknown): string {
  const parts: string[] = [];

  function traverse(value: unknown) {
    if (!value) return;
    const node = value as XmlNodeLike;

    // Handle text nodes
    if (node.nodeType === 3 || typeof node.toString === 'function') {
      const text = node.toString?.() ?? '';
      // Yjs text nodes may be wrapped in XML-like syntax
      if (text && !text.startsWith('<')) {
        parts.push(text);
      }
    }

    // Handle element nodes with children
    if (node._content || node.content) {
      const content = node._content || node.content;
      if (Array.isArray(content)) {
        for (const child of content) {
          traverse(child);
        }
      }
    }

    // Handle Y.XmlFragment and Y.XmlElement
    if (typeof node.toArray === 'function') {
      const children = node.toArray();
      for (const child of children) {
        traverse(child);
      }
    }
  }

  traverse(fragment);

  return parts.join('\n').trim();
}

/**
 * Block-level element names whose closing tag should produce a newline when
 * extracting plain text from ProseMirror XML.
 */
const BLOCK_CLOSE_TAGS = new Set(['paragraph', 'heading', 'blockquote', 'listitem']);

/**
 * Characters that terminate an XML tag name (whitespace, `/`, or `>`).
 * Used by {@link scanTagName} to find the end of the tag name.
 */
const TAG_NAME_TERMINATORS = new Set([0x09, 0x0a, 0x0d, 0x20, 0x2f, 0x3e]);

/**
 * Find the end index of the tag name starting at `start` in `xmlString`.
 * Returns the index of the first whitespace, `/`, or `>` character at or
 * after `start`, or `xmlString.length` if none is found.
 */
function scanTagName(xmlString: string, start: number): number {
  const len = xmlString.length;
  let end = start;
  while (end < len && !TAG_NAME_TERMINATORS.has(xmlString.codePointAt(end) as number)) {
    end++;
  }
  return end;
}

/**
 * Find the index of the closing `>` of a tag whose name ended at `nameEnd`.
 *
 * Honors quoted attribute values (both `"` and `'`) so a `>` inside quotes
 * doesn't terminate the tag early. Returns `-1` if the tag is never closed.
 */
function scanTagEnd(xmlString: string, nameEnd: number): number {
  const len = xmlString.length;
  let j = nameEnd;
  while (j < len) {
    const c = xmlString[j];
    if (c === '"' || c === "'") {
      // Skip the quoted attribute value verbatim.
      const quote = c;
      j++;
      while (j < len && xmlString[j] !== quote) {
        j++;
      }
      j++; // consume closing quote (safe if at end — we'll exit below)
      continue;
    }
    if (c === '>') {
      return j;
    }
    j++;
  }
  return -1;
}

/**
 * Extract plain text from a ProseMirror XML string (for Cloudflare Workers).
 *
 * ProseMirror uses a simple XML format: `<doc><paragraph>text</paragraph></doc>`.
 * We strip every tag and decode a handful of common entities, inserting a
 * newline at the close of block-level elements so search text roughly
 * preserves paragraph boundaries.
 *
 * This is a single-pass linear-time scanner. We can't use a generic regex
 * such as `/<[^<>]+>/g` to strip tags because attribute values may legally
 * contain `>` (e.g. `<link title="a > b">`); such a regex would stop at the
 * `>` inside the quotes and leave a tag fragment in the output. Instead we
 * walk the string and skip over quoted attribute values when scanning for
 * the end of each tag.
 */
export function extractTextFromXmlString(xmlString: string): string {
  let out = '';
  let i = 0;
  const len = xmlString.length;

  while (i < len) {
    if (xmlString[i] !== '<') {
      out += xmlString[i];
      i++;
      continue;
    }

    // We're at the start of a tag. Find its name and end, honoring quoted
    // attribute values so a `>` inside quotes doesn't terminate the tag early.
    const isClosing = xmlString[i + 1] === '/';
    const nameStart = i + (isClosing ? 2 : 1);
    const nameEnd = scanTagName(xmlString, nameStart);
    const tagName = xmlString.slice(nameStart, nameEnd).toLowerCase();
    const tagEnd = scanTagEnd(xmlString, nameEnd);

    if (tagEnd === -1) {
      // Unterminated tag — emit nothing and stop.
      break;
    }

    if (isClosing && BLOCK_CLOSE_TAGS.has(tagName)) {
      out += '\n';
    }
    i = tagEnd + 1;
  }

  // Decode the XML entities (the canonical serializer writes &apos; and
  // &quot; in text). It decodes &amp; last, so &amp;lt; stays &lt;.
  out = decodeXmlEntities(out);

  // Collapse 3+ newlines to 2. {3,} is a fixed repetition on a single
  // character class — no backtracking risk.
  return out.replaceAll(/\n{3,}/g, '\n\n').trim();
}

// ============================================
// get_relationships_graph tool
// ============================================

registerTool({
  tool: {
    name: 'get_relationships_graph',
    title: 'Get Relationships Graph',
    annotations: READ_ONLY_TOOL,
    description:
      'Get all relationships for a project as a graph structure, including backlinks, and the relationship types that the project has. Useful for understanding how elements are connected.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        includeElementDetails: {
          type: 'boolean',
          description: 'Include full element details with each node (default: false)',
        },
      },
      required: ['project'],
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

    const includeDetails = Boolean(args.includeElementDetails);

    // Get all elements
    const elements = await getElements(ctx, username, slug);
    const elementMap = new Map(elements.map((e) => [e.id, e]));

    // Get all relationships using the runtime-aware helper
    let allRelationships: Array<{
      id: string;
      sourceElementId: string;
      targetElementId: string;
      relationshipTypeId: string;
      note?: string;
    }> = [];

    try {
      allRelationships = await runtimeGetRelationships(ctx, username, slug);
    } catch (err) {
      rethrowDocumentReadError(err);
      // No relationships
    }

    let relationshipTypes: RelationshipType[] = [];
    try {
      relationshipTypes = await runtimeGetRelationshipTypes(ctx, username, slug);
    } catch (err) {
      rethrowDocumentReadError(err);
      // No relationship types defined
    }

    const typeMap = new Map(relationshipTypes.map((t) => [t.id, t]));

    // Build graph nodes
    const nodesInGraph = new Set<string>();
    for (const rel of allRelationships) {
      nodesInGraph.add(rel.sourceElementId);
      nodesInGraph.add(rel.targetElementId);
    }

    const nodes = Array.from(nodesInGraph).map((id) => {
      const element = elementMap.get(id);
      if (includeDetails && element) {
        return {
          id,
          name: element.name,
          type: element.type,
          schemaId: element.schemaId,
        };
      }
      return {
        id,
        name: element?.name ?? 'Unknown',
        type: element?.type ?? 'Unknown',
      };
    });

    // Build edges with type names
    const edges = allRelationships.map((rel) => ({
      id: rel.id,
      source: rel.sourceElementId,
      target: rel.targetElementId,
      relationshipType: typeMap.get(rel.relationshipTypeId)?.name ?? rel.relationshipTypeId,
      note: rel.note,
    }));

    // Build adjacency list for convenience
    const adjacency: Record<string, { outgoing: string[]; incoming: string[] }> = {};
    for (const node of nodes) {
      adjacency[node.id] = { outgoing: [], incoming: [] };
    }
    for (const edge of edges) {
      if (adjacency[edge.source]) adjacency[edge.source].outgoing.push(edge.target);
      if (adjacency[edge.target]) adjacency[edge.target].incoming.push(edge.source);
    }

    return {
      content: [
        {
          type: 'text',
          text: `Relationship graph: ${nodes.length} nodes, ${edges.length} edges\n\nRelationship types: ${relationshipTypes.map((t) => `"${t.name}" (${t.id})`).join(', ') || 'none yet'}`,
        },
      ],
      structuredContent: {
        nodes,
        edges,
        adjacency,
        relationshipTypes: relationshipTypes.map(
          ({ id, name, sourceEndpoint, targetEndpoint }) => ({
            id,
            name,
            // Templates and element types that a link can start from and point to; any when empty
            from: sourceEndpoint?.allowedSchemas ?? [],
            to: targetEndpoint?.allowedSchemas ?? [],
          })
        ),
      },
    };
  },
});

// ============================================
// get_project_metadata tool
// ============================================

registerTool({
  tool: {
    name: 'get_project_metadata',
    title: 'Get Project Metadata',
    annotations: READ_ONLY_TOOL,
    description:
      'Get project metadata including title, description, author info, and settings stored in the project.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
      },
      required: ['project'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.READ_PROJECT],
  async execute(
    ctx: McpContext,
    db: unknown,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.READ_PROJECT);
    if ('error' in result) return result.error;
    const { username, slug, projectId } = result.project;

    // Project metadata (name, description, cover, pinned elements) lives in
    // the `projectMeta` map of the project elements doc
    const docId = `${username}:${slug}:elements/`;
    const service = getYjsService(ctx);

    const metadata: Record<string, unknown> = {};
    try {
      const sharedDoc = await service.getDocument(docId);
      const metadataMap = sharedDoc.doc.getMap('projectMeta');

      metadataMap.forEach((value, key) => {
        metadata[key] = convertYjsValue(value);
      });
      // Stored as JSON strings by the frontend
      for (const key of ['pinnedElementIds', 'homePage']) {
        const stored = metadata[key];
        if (typeof stored !== 'string') continue;
        try {
          metadata[key] = JSON.parse(stored) as unknown;
        } catch {
          delete metadata[key];
        }
      }
    } catch (err) {
      rethrowDocumentReadError(err);
      // No metadata document, return basic info
    }

    // Merge the project record (title, description, etc.) from the database.
    // Yjs only holds user-authored metadata; the canonical title/description
    // live in the projects table.
    let dbFields: Record<string, unknown> = {};
    if (db) {
      try {
        const projectRecord = await projectService.findByUsernameAndSlug(
          db as never,
          username,
          slug
        );
        if (projectRecord) {
          dbFields = {
            title: projectRecord.title,
            description: projectRecord.description,
            coverImage: projectRecord.coverImage,
          };
        }
      } catch {
        // DB read is best-effort; fall through to Yjs-only metadata.
      }
    }

    // Add basic project info
    const projectInfo = {
      username,
      slug,
      projectId,
      projectKey: `${username}/${slug}`,
      ...metadata,
      // The DB record is canonical for title/description (spread last so it
      // wins over any Yjs-authored metadata with the same keys).
      ...dbFields,
    };

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(projectInfo, null, 2),
        },
      ],
      structuredContent: projectInfo,
    };
  },
});

// ============================================
// get_publish_plans tool
// ============================================

registerTool({
  tool: {
    name: 'get_publish_plans',
    title: 'Get Publish Plans',
    annotations: READ_ONLY_TOOL,
    description:
      'Get all saved publish/export plans for a project. Publish plans define how content is organized for export (EPUB, PDF, etc.).',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectPropertySchema,
        planId: {
          type: 'string',
          description: 'Optional: get a specific plan by ID',
        },
      },
      required: ['project'],
    },
  },
  requiredPermissions: [MCP_PERMISSIONS.READ_PROJECT],
  async execute(
    ctx: McpContext,
    _db: unknown,
    args: Record<string, unknown>
  ): Promise<McpToolResult> {
    const result = parseProjectParam(ctx, args.project, MCP_PERMISSIONS.READ_PROJECT);
    if ('error' in result) return result.error;
    const { username, slug } = result.project;

    const planId = args.planId as string | undefined;

    // Publish plans live in the `publishPlans` array of the project elements doc,
    // and what was typed into their pages in a map beside it
    const docId = `${username}:${slug}:elements/`;
    const service = getYjsService(ctx);

    try {
      const sharedDoc = await service.getDocument(docId);
      const plansArray = sharedDoc.doc.getArray('publishPlans');
      // forEach (not toJSON) so the Workers document wrapper works too
      const storedPlans: unknown[] = [];
      plansArray.forEach((value) => {
        storedPlans.push(convertYjsValue(value));
      });
      const planTexts = sharedDoc.doc.getMap(PLAN_TEXTS_MAP_KEY);
      const allPlans = uniqueRows(storedPlans).map((plan) => withPlanTexts(plan, planTexts));

      if (planId) {
        const plan = (allPlans as Array<Record<string, unknown>>).find((p) => p.id === planId);
        if (!plan) {
          return {
            content: [{ type: 'text', text: `Error: publish plan "${planId}" not found` }],
            isError: true,
          };
        }
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(plan, null, 2),
            },
          ],
          structuredContent: plan,
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: `Found ${allPlans.length} publish plan(s)`,
          },
        ],
        structuredContent: {
          total: allPlans.length,
          plans: allPlans,
        },
      };
    } catch (err) {
      rethrowDocumentReadError(err);
      return {
        content: [
          {
            type: 'text',
            text: 'No publish plans found',
          },
        ],
        structuredContent: {
          total: 0,
          plans: [],
        },
      };
    }
  },
});
