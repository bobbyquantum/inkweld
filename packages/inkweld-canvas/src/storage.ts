/**
 * How canvases are stored in the project's elements document.
 *
 * Layout: `canvases` → canvas id (`canvas-id.ts`) → { layers: json, objects: Map<id, json>,
 * order: Array<id>, frames?: json, background?, inkColor? }. Objects are stored
 * whole because they are edited whole; the merge that matters is between
 * *different* objects, so two people drawing at once keep both sets of strokes.
 *
 * Every writer (the browser's sync provider, the server's MCP tools) goes
 * through these helpers so they cannot disagree on the layout. Callers pass
 * their own `Y`: the package never imports Yjs at runtime, which would risk a
 * second copy and break class-identity checks.
 */

import type * as YjsTypes from 'yjs';

import { canvasMetadataKey, parseCanvasId } from './canvas-id';
import type { CanvasContents, CanvasEdit } from './edit';
import {
  type CanvasFrame,
  type CanvasLayer,
  type CanvasObject,
  type CanvasPageSettings,
  isBackgroundImage,
  withMissingLayers,
} from './model';
import { readStoredEntries, readStoredEntry } from './stored-values';

/** The Yjs constructors a writer needs. */
export type YjsConstructors = Pick<typeof YjsTypes, 'Map' | 'Array'>;

/** Top-level shared type holding every canvas in the project. */
export const CANVASES_KEY = 'canvases';

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Page colours stored on a canvas map; absent when never set. */
function readPageSettings(
  canvas: YjsTypes.Map<unknown>,
): Partial<CanvasPageSettings> {
  const background = canvas.get('background');
  const inkColor = canvas.get('inkColor');
  const page: Partial<CanvasPageSettings> = {};
  if (typeof background === 'string') page.background = background;
  if (typeof inkColor === 'string') page.inkColor = inkColor;
  return page;
}

/** Read a canvas's shared map into plain objects, in z-order. */
export function readCanvasMap(canvas: YjsTypes.Map<unknown>): CanvasContents {
  const layers = readStoredEntries<CanvasLayer>(
    parseJson<unknown>(canvas.get('layers'), []),
  );
  const page = readPageSettings(canvas);
  // Docs predating frames have no 'frames' key — absent, not empty.
  const frames = canvas.has('frames')
    ? readStoredEntries<CanvasFrame>(
        parseJson<unknown>(canvas.get('frames'), []),
      )
    : undefined;
  const objectsMap = canvas.get('objects') as YjsTypes.Map<string> | undefined;
  const order = (
    canvas.get('order') as YjsTypes.Array<string> | undefined
  )?.toArray();

  if (!objectsMap) {
    const empty: CanvasContents = { layers, objects: [], ...page };
    if (frames !== undefined) empty.frames = frames;
    return empty;
  }

  const seen = new Set<string>();
  const objects: CanvasObject[] = [];
  const readObject = (raw: unknown): CanvasObject | null =>
    readStoredEntry<CanvasObject>(parseJson<unknown>(raw, null));

  for (const id of order ?? []) {
    if (seen.has(id)) continue;
    const object = readObject(objectsMap.get(id));
    if (!object) continue;
    seen.add(id);
    objects.push(object);
  }

  // An object added by a peer whose ordering has not arrived yet still belongs
  // on the canvas — better at the top than invisible.
  for (const [id, raw] of objectsMap) {
    if (seen.has(id)) continue;
    const object = readObject(raw);
    if (object) objects.push(object);
  }

  const contents: CanvasContents = {
    layers: withMissingLayers(layers, objects),
    objects,
    ...page,
  };
  if (frames !== undefined) contents.frames = frames;
  return contents;
}

/** Read one canvas from a document, or `null` when nothing is stored for it. */
export function readCanvasContents(
  doc: YjsTypes.Doc,
  canvasId: string,
): CanvasContents | null {
  const canvas = doc.getMap<YjsTypes.Map<unknown>>(CANVASES_KEY).get(canvasId);
  return canvas ? readCanvasMap(canvas) : null;
}

/** Drop every occurrence of `id` from the z-order array. */
function removeFromOrder(order: YjsTypes.Array<string>, id: string): void {
  for (let i = order.length - 1; i >= 0; i--) {
    if (order.get(i) === id) order.delete(i, 1);
  }
}

/** Replace the z-order wholesale — only used for an explicit restack. */
function replaceOrder(order: YjsTypes.Array<string>, ids: string[]): void {
  if (
    order.length === ids.length &&
    order.toArray().every((id, i) => id === ids[i])
  ) {
    return;
  }
  order.delete(0, order.length);
  order.insert(0, ids);
}

/**
 * The Yjs client id a canvas's map is created under: a hash of the canvas's id,
 * above the 32 bits of a real client's random id. Stored documents depend on it,
 * so it can never change.
 */
function canvasCreatorId(canvasId: string): number {
  let low = 0x811c9dc5;
  let high = 0x1b873593;
  for (const char of canvasId) {
    const code = char.codePointAt(0) ?? 0;
    low = Math.imul(low ^ code, 0x01000193);
    high = Math.imul(high ^ code, 0x5bd1e995);
  }
  return 2 ** 32 * ((high >>> 11) | 1) + (low >>> 0);
}

/**
 * Get a canvas's map, creating it if needed.
 *
 * Yjs keeps one value per key, so if two writers each made their own map for a
 * canvas before they had synced, everything in the losing map would be thrown
 * away. So the map is created under an id only the canvas decides: every writer
 * makes the same items, which Yjs merges into one map holding both sets of
 * objects. The items and their order are part of that, so never change them.
 *
 * Those ids can only be used once. A canvas that was deleted and started again
 * is created under the writer's own id, like one from an earlier release.
 */
function ensureCanvasMap(
  Y: YjsConstructors,
  doc: YjsTypes.Doc,
  canvasId: string,
): YjsTypes.Map<unknown> {
  const canvases = doc.getMap<YjsTypes.Map<unknown>>(CANVASES_KEY);
  const existing = canvases.get(canvasId);
  if (existing) return existing;

  const canvas = new Y.Map<unknown>();
  const creator = canvasCreatorId(canvasId);
  const ownClientId = doc.clientID;
  // Back to the writer's own id before the transaction ends and observers run.
  doc.transact(() => {
    if (!doc.store.clients.has(creator)) doc.clientID = creator;
    try {
      canvases.set(canvasId, canvas);
      canvas.set('layers', '[]');
      canvas.set('objects', new Y.Map<string>());
      canvas.set('order', new Y.Array<string>());
    } finally {
      doc.clientID = ownClientId;
    }
  });
  return canvas;
}

/**
 * The layer list to store with an edit, or undefined to leave it as it is.
 *
 * A layer that is missing from the stored list is read as a stand-in, whose
 * place depends on whether a background picture is on it. An edit of such a
 * picture would move the layer for everybody except the one who made it, whose
 * open canvas keeps the list it has read. So that list is stored first.
 */
function layersForEdit(
  canvas: YjsTypes.Map<unknown>,
  edit: CanvasEdit,
): CanvasLayer[] | undefined {
  if (edit.layers) return edit.layers;

  const objects = canvas.get('objects') as YjsTypes.Map<string>;
  const upserts = edit.upserts ?? [];
  const touched = [...(edit.deletes ?? []), ...upserts.map((o) => o.id)];
  const before = touched.map((id) =>
    parseJson<CanvasObject | null>(objects.get(id), null),
  );
  const backdropLayers = new Set<string>();
  for (const object of [...before, ...upserts]) {
    if (object && isBackgroundImage(object)) backdropLayers.add(object.layerId);
  }
  if (backdropLayers.size === 0) return undefined;

  const stored = new Set(
    parseJson<CanvasLayer[]>(canvas.get('layers'), []).map((l) => l?.id),
  );
  if ([...backdropLayers].every((id) => stored.has(id))) return undefined;

  const { layers } = readCanvasMap(canvas);
  const movesStandIn = layers.some(
    (l) => backdropLayers.has(l.id) && !stored.has(l.id),
  );
  return movesStandIn ? layers : undefined;
}

/**
 * Write a change to a canvas, creating its map if needed. Call inside a
 * transaction so the change arrives at other peers as one update.
 */
export function writeCanvasEdit(
  Y: YjsConstructors,
  doc: YjsTypes.Doc,
  canvasId: string,
  edit: CanvasEdit,
): void {
  const canvas = ensureCanvasMap(Y, doc, canvasId);
  const objects = canvas.get('objects') as YjsTypes.Map<string>;
  const order = canvas.get('order') as YjsTypes.Array<string>;

  const layers = layersForEdit(canvas, edit);
  if (layers) canvas.set('layers', JSON.stringify(layers));
  if (edit.frames) canvas.set('frames', JSON.stringify(edit.frames));
  if (edit.background !== undefined) {
    canvas.set('background', edit.background);
  }
  if (edit.inkColor !== undefined) canvas.set('inkColor', edit.inkColor);

  for (const id of edit.deletes ?? []) {
    objects.delete(id);
    removeFromOrder(order, id);
  }

  for (const object of edit.upserts ?? []) {
    const isNew = !objects.has(object.id);
    objects.set(object.id, JSON.stringify(object));
    // Appending only new ids is what lets concurrent additions merge:
    // neither peer has to rewrite the other's ordering.
    if (isNew && !order.toArray().includes(object.id)) {
      order.push([object.id]);
    }
  }

  if (edit.order) replaceOrder(order, edit.order);
}

/** The part of an element this module needs. */
interface ElementWithMetadata {
  id: string;
  version?: number;
  metadata?: Record<string, string>;
}

/**
 * Mirror a canvas's stored contents onto its element's metadata
 * (`canvasMetadataKey`), the interchange format that archives, templates and
 * the media-usage scan read. Call inside a transaction.
 */
export function mirrorCanvasToElement(
  doc: YjsTypes.Doc,
  canvasId: string,
): void {
  const contents = readCanvasContents(doc, canvasId);
  if (!contents) return;

  const { elementId } = parseCanvasId(canvasId);
  const elements = doc.getArray<ElementWithMetadata>('elements');
  const rows = elements.toArray();
  // Of several copies, the one whose content the app shows, and `version`
  // counts the change (see rows.ts in @inkweld/project-library).
  let index = -1;
  rows.forEach((row, i) => {
    if (row.id !== elementId) return;
    if (index === -1 || (row.version ?? 0) > (rows[index].version ?? 0)) {
      index = i;
    }
  });
  if (index === -1) return;

  const element = rows[index];
  const key = canvasMetadataKey(canvasId);
  const serialized = JSON.stringify(contents);
  if (element.metadata?.[key] === serialized) return;

  elements.delete(index, 1);
  elements.insert(index, [
    {
      ...element,
      version: (element.version ?? 0) + 1,
      metadata: { ...element.metadata, [key]: serialized },
    },
  ]);
}
