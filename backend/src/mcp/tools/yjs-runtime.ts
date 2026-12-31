/**
 * Runtime-aware Yjs Access Layer
 *
 * Provides a unified interface for accessing Yjs documents that works on both:
 * - Bun runtime: Uses LevelDB-based yjsService
 * - Cloudflare Workers: Uses Durable Object HTTP API via YjsWorkerService
 *
 * Runtime detection is based on the presence of ctx.env?.YJS_PROJECTS
 */

import { withProseTabs } from '../../utils/prose-tabs';
import { type SchemaLike } from '../../utils/schema-hash';
import type { McpContext } from '../mcp.types';
import { type Element } from '../../schemas/element.schemas';
import {
  readElementRows,
  TRASH_MAP_KEY,
  trashedElements,
  uniqueRows,
  writeElementRows,
  writeRows,
} from '@inkweld/project-library';
import { parseXmlToYjsNodes } from '@inkweld/prosemirror/xml';
import { xmlContentToText, yjsFragmentToXml } from '../../utils/xml-utils';
import { YjsWorkerService, type YjsWorkerContext } from '../../services/yjs-worker.service';
import {
  deleteYMapPath,
  expandWorldbuildingPaths,
  setYMapPath,
  yMapUpdatesConflict,
} from '../../utils/yjs-map-path';
import { openEditableDocument, readElements } from '../../services/yjs-document-access';
import {
  reconcileRelationshipFieldsInDoc,
  type RelationshipFieldReconcile,
  type RelationshipFieldReconcileResult,
  type StoredRelationship,
} from '../../utils/relationship-field-reconcile';
import {
  type ElementTag,
  type TagDefinition,
  readElementTags,
  readTagDefinitions,
  removeTagsOfElements as removeTagsOfElementsInDoc,
} from './tag-store';

/**
 * Check if running on Cloudflare Workers (has DO bindings)
 */
export function isCloudflareWorkers(ctx: McpContext): boolean {
  return !!ctx.env?.YJS_PROJECTS;
}

/**
 * Get elements for a project (works on both runtimes)
 */
export function getElements(ctx: McpContext, username: string, slug: string): Promise<Element[]> {
  return readElements(username, slug, ctx);
}

/** The project tree after a change, and what the caller wants to know about it. */
export interface TreeChange<T> {
  /** The whole tree, in its sequence and with its levels. */
  elements: Element[];
  result: T;
}

/**
 * Change the project tree in one step (works on both runtimes). `change` gets
 * the elements as they are now and gives back how they should be; when it
 * throws, nothing is written.
 *
 * It can't wait for anything, so that nobody's change can come in between:
 * handing over a list that was read earlier would undo what others did since,
 * the app or another call of the same agent. On Bun `change` works on the live
 * document. On Workers it works on a copy, and only the rows it wrote go to
 * the Durable Object, which merges them like the change of any other device.
 */
export async function changeElements<T>(
  ctx: McpContext,
  username: string,
  slug: string,
  change: (elements: Element[]) => TreeChange<T>
): Promise<T> {
  const editable = await openEditableDocument(`${username}:${slug}:elements/`, {
    env: ctx.env,
    authToken: ctx.authToken,
  });
  const rows = editable.doc.getArray<Element>('elements');
  const result = editable.doc.transact(() => {
    const changed = change(readElementRows(rows));
    writeElementRows(rows, changed.elements);
    return changed.result;
  });
  await editable.commit();
  return result;
}

/**
 * Get a worldbuilding document (works on both runtimes)
 * Returns a wrapper that provides Map-like access to the document data
 */
export interface WorldbuildingDoc {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  has(key: string): boolean;
  toJSON(): Record<string, unknown>;
}

export async function getWorldbuildingDoc(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string
): Promise<WorldbuildingDoc> {
  const docId = `${username}:${slug}:${elementId}/`;

  if (isCloudflareWorkers(ctx)) {
    // Cloudflare Workers: use DO HTTP API
    const workerCtx: YjsWorkerContext = {
      env: ctx.env as { YJS_PROJECTS: NonNullable<NonNullable<typeof ctx.env>['YJS_PROJECTS']> },
      authToken: ctx.authToken ?? '',
    };
    const workerService = new YjsWorkerService(workerCtx);
    const wrapperDoc = await workerService.getDocument(docId);

    // The worker service returns a read-only wrapper, but we need write capability
    // For now, throw an error for write operations on Workers (not yet implemented)
    const data: Record<string, unknown> = {};

    // Merge the root, worldbuilding and identity maps (identity wins)
    for (const name of ['root', 'worldbuilding', 'identity']) {
      wrapperDoc.doc.getMap(name).forEach((value, key) => {
        data[key] = value;
      });
    }

    return {
      get: (key: string) => data[key],
      set: (_key: string, _value: unknown) => {
        throw new Error('Worldbuilding write not yet supported on Cloudflare Workers');
      },
      has: (key: string) => key in data,
      toJSON: () => ({ ...data }),
    };
  } else {
    // Bun: use LevelDB service
    const { yjsService } = await import('../../services/yjs.service');
    const sharedDoc = await yjsService.getDocument(docId);
    const rootMap = sharedDoc.doc.getMap('root');
    const worldbuildingMap = sharedDoc.doc.getMap('worldbuilding');
    const identityMap = sharedDoc.doc.getMap('identity');

    return {
      get: (key: string) => {
        // Check identity first, then worldbuilding, then root
        if (identityMap.has(key)) return identityMap.get(key);
        if (worldbuildingMap.has(key)) return worldbuildingMap.get(key);
        return rootMap.get(key);
      },
      set: (key: string, value: unknown) => {
        // Set in identity map (standard location for worldbuilding)
        identityMap.set(key, value);
      },
      has: (key: string) => identityMap.has(key) || worldbuildingMap.has(key) || rootMap.has(key),
      toJSON: () => ({
        ...rootMap.toJSON(),
        ...worldbuildingMap.toJSON(),
        ...identityMap.toJSON(),
      }),
    };
  }
}

/**
 * Read an element's `worldbuilding` map as plain JSON on Cloudflare Workers,
 * with the text of its prose tabs as a snapshot carries it (`withProseTabs`).
 * This is the same data the Bun snapshot path reads straight from the Y.Doc.
 */
export async function getWorkerWorldbuildingData(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string
): Promise<Record<string, unknown>> {
  const workerService = new YjsWorkerService({
    env: ctx.env as { YJS_PROJECTS: NonNullable<NonNullable<typeof ctx.env>['YJS_PROJECTS']> },
    authToken: ctx.authToken ?? '',
  });
  const doc = await workerService.getDocument(`${username}:${slug}:${elementId}/`);
  const data: Record<string, unknown> = {};
  doc.doc.getMap('worldbuilding').forEach((value, key) => {
    data[key] = value;
  });
  return withProseTabs(data, doc.doc);
}

/**
 * Update worldbuilding data (works on both runtimes)
 */
export function updateWorldbuilding(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  updates: Record<string, unknown>,
  mapName: ElementMapName = 'worldbuilding'
): Promise<void> {
  return updateElementMaps(ctx, username, slug, elementId, { [mapName]: updates });
}

/** The maps of an element's document that hold its fields and its template. */
type ElementMapName = 'worldbuilding' | 'identity' | 'schema';

/**
 * Update several maps of an element at once (works on both runtimes). When
 * something can't be written in one of them, nothing is written in any.
 */
export async function updateElementMaps(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  updates: Partial<Record<ElementMapName, Record<string, unknown>>>
): Promise<void> {
  const docId = `${username}:${slug}:${elementId}/`;

  // A dotted key addresses a nested Y.Map (`description.terrain`), on both
  // runtimes. Template fields also merge a plain-object value into the nested
  // map, as the frontend does; the schema map keeps its snapshot object whole.
  const byMap = Object.entries(updates).map(([mapName, values]) => ({
    mapName,
    paths:
      mapName === 'worldbuilding'
        ? expandWorldbuildingPaths(values)
        : Object.entries(values).map(([path, value]) => ({ path, value })),
  }));

  if (isCloudflareWorkers(ctx)) {
    // Cloudflare Workers: use DO HTTP API
    const workerCtx: YjsWorkerContext = {
      env: ctx.env as { YJS_PROJECTS: NonNullable<NonNullable<typeof ctx.env>['YJS_PROJECTS']> },
      authToken: ctx.authToken ?? '',
    };
    const workerService = new YjsWorkerService(workerCtx);

    // The DO creates the root map by name and any missing nested maps
    await workerService.applyUpdates(
      docId,
      byMap.flatMap(({ mapName, paths }) =>
        paths.map(({ path, value }) => ({ path: `${mapName}.${path}`, value }))
      )
    );
  } else {
    // Bun: use LevelDB service
    const { yjsService } = await import('../../services/yjs.service');
    const { doc } = await yjsService.getDocument(docId);

    const conflict = byMap
      .map(({ mapName, paths }) => yMapUpdatesConflict(doc.getMap(mapName), paths))
      .find((reason) => reason !== null);
    if (conflict) throw new Error(conflict);

    doc.transact(() => {
      for (const { mapName, paths } of byMap) {
        for (const { path, value } of paths) {
          setYMapPath(doc.getMap(mapName), path.split('.'), value);
        }
      }
    });
  }
}

/**
 * Read the current ProseMirror content of a document (works on both runtimes).
 *
 * Returns the canonical XML string and a plain-text word count. Used by the
 * `update_document_content` MCP tool to compute a real `wordsDelta` against
 * the pre-update state, so the activity feed reflects how much the document
 * actually changed rather than always recording 0.
 *
 * @param ctx - MCP context
 * @param username - Project owner username
 * @param slug - Project slug
 * @param elementId - Document element ID
 */
export async function getDocumentContent(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string
): Promise<{ xmlContent: string; wordCount: number }> {
  const docId = `${username}:${slug}:${elementId}/`;

  if (isCloudflareWorkers(ctx)) {
    const workerCtx: YjsWorkerContext = {
      env: ctx.env as { YJS_PROJECTS: NonNullable<NonNullable<typeof ctx.env>['YJS_PROJECTS']> },
      authToken: ctx.authToken ?? '',
    };
    const workerService = new YjsWorkerService(workerCtx);
    const doc = await workerService.getDocument(docId);
    const xmlFragment = doc.doc.getXmlFragment('prosemirror');
    if (!xmlFragment) {
      return { xmlContent: '', wordCount: 0 };
    }
    const xmlContent = yjsFragmentToXml(xmlFragment);
    const wordCount = countWordsFromXml(xmlContent);
    return { xmlContent, wordCount };
  }

  // Bun: use LevelDB service for direct Yjs access
  const { yjsService } = await import('../../services/yjs.service');
  const sharedDoc = await yjsService.getDocument(docId);
  const xmlFragment = sharedDoc.doc.getXmlFragment('prosemirror');
  const xmlContent = yjsFragmentToXml(xmlFragment);
  const wordCount = countWordsFromXml(xmlContent);
  return { xmlContent, wordCount };
}

/**
 * Count words in a ProseMirror XML string by reusing the canonical
 * `xmlContentToText` utility (so pre/post counts can never diverge) and
 * applying the same whitespace-split + non-empty filter the rest of the
 * codebase uses for `document_edit` events.
 */
function countWordsFromXml(xmlContent: string): number {
  const text = xmlContentToText(xmlContent);
  return text.split(/\s+/).filter((w) => w.length > 0).length;
}

/**
 * Update document ProseMirror content (works on both runtimes)
 *
 * Replaces the content of a document's ProseMirror XmlFragment with new XML content.
 * Uses forward CRDT operations (delete + insert) within a Yjs transaction to ensure
 * proper sync with all connected clients.
 *
 * @param ctx - MCP context
 * @param username - Project owner username
 * @param slug - Project slug
 * @param elementId - Document element ID
 * @param xmlContent - ProseMirror XML string (e.g., "<paragraph>Hello world</paragraph>")
 */
export async function updateDocumentContent(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  xmlContent: string
): Promise<void> {
  const docId = `${username}:${slug}:${elementId}/`;

  if (isCloudflareWorkers(ctx)) {
    // Cloudflare Workers: Send XML to the DO which handles
    // the Yjs XmlFragment operations directly
    const workerCtx: YjsWorkerContext = {
      env: ctx.env as { YJS_PROJECTS: NonNullable<NonNullable<typeof ctx.env>['YJS_PROJECTS']> },
      authToken: ctx.authToken ?? '',
    };
    const workerService = new YjsWorkerService(workerCtx);
    await workerService.updateProsemirrorContent(docId, xmlContent);
  } else {
    // Bun: use LevelDB service for direct Yjs access
    const Y = await import('yjs');
    const parsedNodes = parseXmlToYjsNodes(Y, xmlContent);

    const { yjsService } = await import('../../services/yjs.service');
    const sharedDoc = await yjsService.getDocument(docId);
    const xmlFragment = sharedDoc.doc.getXmlFragment('prosemirror');

    // Apply as a single transaction (forward CRDT operations)
    sharedDoc.doc.transact(() => {
      // Clear existing content
      if (xmlFragment.length > 0) {
        xmlFragment.delete(0, xmlFragment.length);
      }
      // Insert new content
      if (parsedNodes.length > 0) {
        xmlFragment.insert(0, parsedNodes);
      }
    });
  }
}

/**
 * Relationship type stored in the relationships array
 */
export type Relationship = StoredRelationship;

/**
 * Read the project's worldbuilding schema library (works on both runtimes).
 *
 * Schemas live in the `schemas` array of the project elements doc, which is
 * where the frontend's sync provider persists them.
 */
export function getSchemas(ctx: McpContext, username: string, slug: string): Promise<SchemaLike[]> {
  return getProjectRows<SchemaLike>(ctx, username, slug, 'schemas');
}

/** One end of a kind of relationship. */
interface RelationshipEnd {
  /** Template ids and element types it can be; any when empty. */
  allowedSchemas?: string[];
  maxCount?: number | null;
}

/** A kind of relationship, as the project's settings define it. */
export interface RelationshipType {
  id: string;
  name: string;
  sourceEndpoint?: RelationshipEnd;
  targetEndpoint?: RelationshipEnd;
}

/** Get the project's kinds of relationship (works on both runtimes). The app shows no others. */
export function getRelationshipTypes(
  ctx: McpContext,
  username: string,
  slug: string
): Promise<RelationshipType[]> {
  return getProjectRows<RelationshipType>(ctx, username, slug, 'customRelationshipTypes');
}

/**
 * Every element in the project's Trash, by id (works on both runtimes). The
 * writer deleted them, and can still restore them with their relationships.
 */
export async function getTrashedElements(
  ctx: McpContext,
  username: string,
  slug: string
): Promise<Map<string, Element>> {
  const doc = await getElementsDoc(ctx, username, slug);
  return trashedElements<Element>(valuesOf(doc.getMap(TRASH_MAP_KEY)));
}

/** A list or map of a document, as both runtimes give it. */
interface StoredValues {
  forEach: (callback: (value: unknown) => void) => void;
}

function valuesOf(stored: StoredValues): unknown[] {
  const values: unknown[] = [];
  stored.forEach((value) => values.push(value));
  return values;
}

/** The project's elements document, for reading. */
async function getElementsDoc(
  ctx: McpContext,
  username: string,
  slug: string
): Promise<Record<'getArray' | 'getMap', (name: string) => StoredValues>> {
  const docId = `${username}:${slug}:elements/`;
  if (isCloudflareWorkers(ctx)) {
    const workerService = new YjsWorkerService({
      env: ctx.env as { YJS_PROJECTS: NonNullable<NonNullable<typeof ctx.env>['YJS_PROJECTS']> },
      authToken: ctx.authToken ?? '',
    });
    return (await workerService.getDocument(docId)).doc;
  }
  const { yjsService } = await import('../../services/yjs.service');
  return (await yjsService.getDocument(docId)).doc;
}

/** The rows of a list in the project's elements document, one per id. */
async function getProjectRows<T extends { id: string }>(
  ctx: McpContext,
  username: string,
  slug: string,
  arrayName: string
): Promise<T[]> {
  const isRow = (value: unknown): value is T =>
    !!value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string';
  const doc = await getElementsDoc(ctx, username, slug);
  return uniqueRows(valuesOf(doc.getArray(arrayName)).filter(isRow));
}

/**
 * Get the schema a worldbuilding element renders with (works on both runtimes):
 * its own copy (`schema.snapshot`), or else the shared project schema named by
 * `worldbuilding.schemaId` — the same resolution as the frontend's
 * `WorldbuildingService.getElementSchemaState`. Null when neither exists.
 */
export async function getElementSchema(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string
): Promise<SchemaLike | null> {
  const docId = `${username}:${slug}:${elementId}/`;
  let doc: { getMap: (name: string) => { get: (key: string) => unknown } };
  if (isCloudflareWorkers(ctx)) {
    const workerService = new YjsWorkerService({
      env: ctx.env as { YJS_PROJECTS: NonNullable<NonNullable<typeof ctx.env>['YJS_PROJECTS']> },
      authToken: ctx.authToken ?? '',
    });
    doc = (await workerService.getDocument(docId)).doc;
  } else {
    const { yjsService } = await import('../../services/yjs.service');
    doc = (await yjsService.getDocument(docId)).doc;
  }

  const copy = doc.getMap('schema').get('snapshot') as SchemaLike | undefined;
  if (copy && typeof copy === 'object' && Array.isArray(copy.tabs)) return copy;

  const schemaId = doc.getMap('worldbuilding').get('schemaId');
  if (typeof schemaId !== 'string' || !schemaId) return null;
  const schemas = await getSchemas(ctx, username, slug);
  return schemas.find((schema) => schema.id === schemaId) ?? null;
}

/**
 * Get all relationships for a project (works on both runtimes)
 */
export async function getRelationships(
  ctx: McpContext,
  username: string,
  slug: string
): Promise<Relationship[]> {
  const docId = `${username}:${slug}:elements/`;

  if (isCloudflareWorkers(ctx)) {
    // Cloudflare Workers: use DO HTTP API to get document and read relationships array
    const workerCtx: YjsWorkerContext = {
      env: ctx.env as { YJS_PROJECTS: NonNullable<NonNullable<typeof ctx.env>['YJS_PROJECTS']> },
      authToken: ctx.authToken ?? '',
    };
    const workerService = new YjsWorkerService(workerCtx);
    const doc = await workerService.getDocument(docId);
    const relationshipsArray = doc.doc.getArray('relationships');
    const relationships: Relationship[] = [];
    relationshipsArray.forEach((value) => {
      if (value && typeof value === 'object') {
        relationships.push(value as Relationship);
      }
    });
    return uniqueRows(relationships);
  } else {
    // Bun: use LevelDB service
    const { yjsService } = await import('../../services/yjs.service');
    const sharedDoc = await yjsService.getDocument(docId);
    const relationshipsArray = sharedDoc.doc.getArray('relationships');
    return uniqueRows(relationshipsArray.toJSON() as Relationship[]);
  }
}

/**
 * Replace all relationships in a project (works on both runtimes)
 */
export async function replaceAllRelationships(
  ctx: McpContext,
  username: string,
  slug: string,
  relationships: Relationship[]
): Promise<void> {
  const docId = `${username}:${slug}:elements/`;

  if (isCloudflareWorkers(ctx)) {
    // Cloudflare Workers: use DO HTTP API
    const workerCtx: YjsWorkerContext = {
      env: ctx.env as { YJS_PROJECTS: NonNullable<NonNullable<typeof ctx.env>['YJS_PROJECTS']> },
      authToken: ctx.authToken ?? '',
    };
    const workerService = new YjsWorkerService(workerCtx);
    await workerService.mutateRelationships(docId, 'replace', relationships);
  } else {
    // Bun: use LevelDB service
    const { yjsService } = await import('../../services/yjs.service');
    const sharedDoc = await yjsService.getDocument(docId);
    const relationshipsArray = sharedDoc.doc.getArray<Relationship>('relationships');
    sharedDoc.doc.transact(() => {
      writeRows(relationshipsArray, relationships);
    });
  }
}

/**
 * Add a relationship (works on both runtimes)
 */
export async function addRelationship(
  ctx: McpContext,
  username: string,
  slug: string,
  relationship: Relationship
): Promise<void> {
  const docId = `${username}:${slug}:elements/`;

  if (isCloudflareWorkers(ctx)) {
    // Cloudflare Workers: use DO HTTP API
    const workerCtx: YjsWorkerContext = {
      env: ctx.env as { YJS_PROJECTS: NonNullable<NonNullable<typeof ctx.env>['YJS_PROJECTS']> },
      authToken: ctx.authToken ?? '',
    };
    const workerService = new YjsWorkerService(workerCtx);
    await workerService.mutateRelationships(docId, 'add', [relationship]);
  } else {
    // Bun: use LevelDB service
    const { yjsService } = await import('../../services/yjs.service');
    const sharedDoc = await yjsService.getDocument(docId);
    const relationshipsArray = sharedDoc.doc.getArray('relationships');
    sharedDoc.doc.transact(() => {
      relationshipsArray.push([relationship]);
    });
  }
}

/** Relationships to remove (by id) and to add. */
export interface RelationshipChanges {
  removeIds?: readonly string[];
  add?: readonly Relationship[];
}

/**
 * Remove relationships by id and add new ones in one transaction on the
 * project elements doc (works on both runtimes). Removing by id, rather than
 * replacing the whole array, leaves relationships others add meanwhile alone.
 * Returns the relationships actually removed.
 *
 * Don't plan a read-then-write with this (on Workers the edit is made to a
 * copy, so two concurrent plans both apply): use
 * {@link reconcileRelationshipFields} for relationship fields.
 */
export async function applyRelationshipChanges(
  ctx: McpContext,
  username: string,
  slug: string,
  changes: RelationshipChanges
): Promise<Relationship[]> {
  if ((changes.removeIds ?? []).length === 0 && (changes.add ?? []).length === 0) {
    return [];
  }

  const editable = await openEditableDocument(`${username}:${slug}:elements/`, {
    env: ctx.env,
    authToken: ctx.authToken,
  });
  const relationshipsArray = editable.doc.getArray<Relationship>('relationships');
  const removed: Relationship[] = [];
  editable.doc.transact(() => {
    const removeIds = new Set(changes.removeIds ?? []);
    // From the end, so earlier indexes stay valid while deleting.
    for (let index = relationshipsArray.length - 1; index >= 0; index--) {
      const relationship = relationshipsArray.get(index);
      if (relationship && removeIds.has(relationship.id)) {
        relationshipsArray.delete(index, 1);
        removed.unshift(relationship);
      }
    }
    if (changes.add && changes.add.length > 0) relationshipsArray.push([...changes.add]);
  });
  await editable.commit();
  return removed;
}

/**
 * Make relationship fields link exactly the ids asked for (works on both
 * runtimes), planned with `planRelationshipFieldLinks` against the
 * relationships as they are on the shared document when the change is
 * applied, so concurrent MCP writes are serialised:
 *
 * - Bun: on the live shared doc, in one transaction.
 * - Workers: the project Durable Object plans and applies it on its shared
 *   doc (`relationships.action: 'reconcile'`). Planning on the Worker's copy
 *   instead would let two concurrent updates of a single-valued field each
 *   add a link, and both would survive the merge.
 */
export async function reconcileRelationshipFields(
  ctx: McpContext,
  username: string,
  slug: string,
  fields: RelationshipFieldReconcile[]
): Promise<RelationshipFieldReconcileResult[]> {
  if (fields.length === 0) return [];
  const docId = `${username}:${slug}:elements/`;

  if (isCloudflareWorkers(ctx)) {
    const workerService = new YjsWorkerService({
      env: ctx.env as { YJS_PROJECTS: NonNullable<NonNullable<typeof ctx.env>['YJS_PROJECTS']> },
      authToken: ctx.authToken ?? '',
    });
    return workerService.reconcileRelationshipFields(docId, fields);
  }
  const { yjsService } = await import('../../services/yjs.service');
  const { doc } = await yjsService.getDocument(docId);
  return reconcileRelationshipFieldsInDoc(doc, fields);
}

/**
 * Delete keys (dotted paths address nested fields) from an element's
 * `worldbuilding` map (works on both runtimes). Paths that aren't there are
 * skipped. Returns the paths that were deleted.
 */
export async function deleteWorldbuildingPaths(
  ctx: McpContext,
  username: string,
  slug: string,
  elementId: string,
  paths: readonly string[]
): Promise<string[]> {
  if (paths.length === 0) return [];
  const editable = await openEditableDocument(`${username}:${slug}:${elementId}/`, {
    env: ctx.env,
    authToken: ctx.authToken,
  });
  const map = editable.doc.getMap('worldbuilding');
  const deleted = editable.doc.transact(() =>
    paths.filter((path) => deleteYMapPath(map, path.split('.')))
  );
  await editable.commit();
  return deleted;
}

/**
 * Update project metadata coverMediaId in the Yjs elements document (works on both runtimes).
 *
 * The frontend stores `coverMediaId` in the `projectMeta` Y.Map inside the elements doc
 * (`${username}:${slug}:elements/`). When MCP changes the cover, we must update this so
 * all connected clients immediately see the new cover.
 *
 * A cover set this way is a manual image, so any live canvas cover source is
 * unlinked at the same time — otherwise the next canvas edit would silently
 * overwrite the image MCP just installed.
 */
export async function updateProjectMetaCoverMediaId(
  ctx: McpContext,
  username: string,
  slug: string,
  coverMediaId: string
): Promise<void> {
  const docId = `${username}:${slug}:elements/`;

  if (isCloudflareWorkers(ctx)) {
    // Cloudflare Workers: use DO HTTP API with path-based updates
    const workerCtx: YjsWorkerContext = {
      env: ctx.env as { YJS_PROJECTS: NonNullable<NonNullable<typeof ctx.env>['YJS_PROJECTS']> },
      authToken: ctx.authToken ?? '',
    };
    const workerService = new YjsWorkerService(workerCtx);
    await workerService.applyUpdates(docId, [
      { path: 'projectMeta.coverMediaId', value: coverMediaId },
      // The DO API can only set values; the frontend treats '' as "no source".
      { path: 'projectMeta.coverSource', value: '' },
      { path: 'projectMeta.updatedAt', value: new Date().toISOString() },
    ]);
  } else {
    // Bun: use LevelDB service
    const { yjsService } = await import('../../services/yjs.service');
    const sharedDoc = await yjsService.getDocument(docId);
    const metaMap = sharedDoc.doc.getMap<string>('projectMeta');
    sharedDoc.doc.transact(() => {
      metaMap.set('coverMediaId', coverMediaId);
      metaMap.delete('coverSource');
      metaMap.set('updatedAt', new Date().toISOString());
    });
  }
}

/**
 * Read the project's tag definitions and tag assignments (works on both
 * runtimes). See `tag-store.ts` for where they live.
 */
export async function getProjectTags(
  ctx: McpContext,
  username: string,
  slug: string
): Promise<{ definitions: TagDefinition[]; assignments: ElementTag[] }> {
  const { doc } = await openEditableDocument(`${username}:${slug}:elements/`, {
    env: ctx.env,
    authToken: ctx.authToken,
  });
  return { definitions: readTagDefinitions(doc), assignments: readElementTags(doc) };
}

/**
 * Remove every tag from the given elements (works on both runtimes), so
 * deleted elements don't keep counting towards a tag. Returns how many tag
 * assignments were removed.
 */
export async function removeTagsOfElements(
  ctx: McpContext,
  username: string,
  slug: string,
  elementIds: string[]
): Promise<number> {
  const editable = await openEditableDocument(`${username}:${slug}:elements/`, {
    env: ctx.env,
    authToken: ctx.authToken,
  });
  const removed = editable.doc.transact(() => removeTagsOfElementsInDoc(editable.doc, elementIds));
  await editable.commit();
  return removed;
}
