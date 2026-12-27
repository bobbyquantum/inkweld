/**
 * Granular canvas changes.
 *
 * A canvas used to be persisted as one JSON blob on the owning element, which
 * meant every stroke rewrote the whole canvas — and, because element metadata
 * lives in the project's element array, the whole project with it. Two people
 * drawing at once simply overwrote each other.
 *
 * These helpers describe a change as the objects that actually moved, so a
 * sync provider can write per-object entries that merge instead of a blob that
 * clobbers. They are pure: no Yjs, no Angular, no I/O.
 */

import {
  type CanvasConfig,
  type CanvasFrame,
  type CanvasLayer,
  type CanvasObject,
  type CanvasPageSettings,
  withMissingLayers,
} from './model';
import { readStoredEntries } from './stored-values';

/**
 * The synced contents of a canvas — everything except which element owns it.
 * Page colours are optional here: a provider may hold a canvas that was
 * seeded without them, and the config layer fills in defaults.
 */
export type CanvasContents = Omit<
  CanvasConfig,
  'elementId' | keyof CanvasPageSettings
> &
  Partial<CanvasPageSettings>;

/** A minimal description of what changed on a canvas. */
export interface CanvasEdit {
  /** Full layer list, present only when a layer changed. */
  layers?: CanvasLayer[];
  /** Full frame list, present only when a frame changed. */
  frames?: CanvasFrame[];
  /** New page background colour, present only when it changed. */
  background?: string;
  /** New default ink colour, present only when it changed. */
  inkColor?: string;
  /** Objects that were added or modified. */
  upserts?: CanvasObject[];
  /** Ids of objects that were removed. */
  deletes?: string[];
  /**
   * Full object id list in z-order, present only when objects were reordered.
   * Plain adds and removes don't need it: the provider appends new ids and
   * drops deleted ones, which is what lets two peers add strokes at the same
   * time without fighting over a shared ordering.
   */
  order?: string[];
}

/**
 * Element metadata key holding a canvas snapshot.
 *
 * This is no longer the live editing surface, but it remains the interchange
 * format: archives, project templates and the media-usage scan all read it.
 */
export const CANVAS_CONFIG_META_KEY = 'canvasConfig';

/** Empty canvas contents — a canvas nobody has drawn on yet. */
export function emptyCanvasContents(): CanvasContents {
  return { layers: [], objects: [] };
}

/**
 * Parse a canvas snapshot from element metadata. Returns `null` when the value
 * is missing or unusable, so callers can fall back to defaults.
 */
export function parseCanvasContents(
  serialized: string | null | undefined,
): CanvasContents | null {
  if (!serialized) return null;
  try {
    const parsed = JSON.parse(serialized) as Partial<CanvasContents>;
    const layers = readStoredEntries<CanvasLayer>(parsed.layers);
    const objects = readStoredEntries<CanvasObject>(parsed.objects);
    const contents: CanvasContents = {
      layers: withMissingLayers(layers, objects),
      objects,
    };
    // Absent stays absent — a snapshot without frames must not be
    // mistaken for one that deleted them.
    if (Array.isArray(parsed.frames)) {
      contents.frames = readStoredEntries<CanvasFrame>(parsed.frames);
    }
    if (typeof parsed.background === 'string') {
      contents.background = parsed.background;
    }
    if (typeof parsed.inkColor === 'string') {
      contents.inkColor = parsed.inkColor;
    }
    return contents;
  } catch {
    return null;
  }
}

/** True when the edit carries no actual change. */
export function isEmptyCanvasEdit(edit: CanvasEdit): boolean {
  return (
    edit.layers === undefined &&
    edit.frames === undefined &&
    edit.background === undefined &&
    edit.inkColor === undefined &&
    edit.order === undefined &&
    !edit.upserts?.length &&
    !edit.deletes?.length
  );
}

/**
 * Work out what changed between two canvas states.
 *
 * Comparison is by reference: every canvas mutation rebuilds the arrays it
 * touches and reuses the objects it doesn't, so an unchanged object is
 * literally the same object. That makes the diff O(n) in cheap comparisons
 * rather than a deep structural walk.
 */
export function diffCanvasContents(
  previous: CanvasContents | null,
  next: CanvasContents,
): CanvasEdit {
  const edit: CanvasEdit = {};

  if (previous?.layers !== next.layers) {
    edit.layers = next.layers;
  }

  if (previous?.frames !== next.frames) {
    // `[]` (not undefined) when the last frame is deleted — undefined in an
    // edit means "no change".
    edit.frames = next.frames ?? [];
  }

  // Page colours are scalars, so compare by value; an unset colour is not a
  // change (the config layer substitutes a default rather than syncing one).
  if (
    next.background !== undefined &&
    previous?.background !== next.background
  ) {
    edit.background = next.background;
  }
  if (next.inkColor !== undefined && previous?.inkColor !== next.inkColor) {
    edit.inkColor = next.inkColor;
  }

  const previousObjects = previous?.objects ?? [];
  const previousById = new Map(previousObjects.map((o) => [o.id, o]));

  const upserts: CanvasObject[] = [];
  for (const object of next.objects) {
    if (previousById.get(object.id) !== object) upserts.push(object);
  }
  if (upserts.length > 0) edit.upserts = upserts;

  const nextIds = new Set(next.objects.map((o) => o.id));
  const deletes = previousObjects
    .filter((o) => !nextIds.has(o.id))
    .map((o) => o.id);
  if (deletes.length > 0) edit.deletes = deletes;

  if (orderChanged(previousObjects, next.objects, deletes.length > 0)) {
    edit.order = next.objects.map((o) => o.id);
  }

  return edit;
}

/**
 * Whether the z-order changed beyond appends and removals, which providers
 * handle without being told the whole sequence.
 */
function orderChanged(
  previous: CanvasObject[],
  next: CanvasObject[],
  hasDeletes: boolean,
): boolean {
  const previousIds = hasDeletes
    ? previous.filter((o) => next.some((n) => n.id === o.id)).map((o) => o.id)
    : previous.map((o) => o.id);

  // Anything the provider will append must sit at the end to be an append.
  if (next.length < previousIds.length) return true;
  for (const [index, id] of previousIds.entries()) {
    if (next[index]?.id !== id) return true;
  }
  return false;
}

/**
 * Apply an edit to canvas contents, returning new contents.
 *
 * Used by providers that persist a canvas as a single document, where there is
 * no concurrency to merge and the edit is just a compact way to describe the
 * change.
 */
export function applyCanvasEdit(
  contents: CanvasContents,
  edit: CanvasEdit,
): CanvasContents {
  const layers = edit.layers ?? contents.layers;
  const frames = edit.frames ?? contents.frames;

  const byId = new Map(contents.objects.map((o) => [o.id, o]));

  for (const id of edit.deletes ?? []) byId.delete(id);

  // Only what survived keeps its place: an id deleted and added back in one
  // edit goes on top, as it does in the Yjs layout.
  const order = contents.objects.map((o) => o.id).filter((id) => byId.has(id));

  for (const object of edit.upserts ?? []) {
    if (!byId.has(object.id)) order.push(object.id);
    byId.set(object.id, object);
  }

  const sequence = edit.order ?? order;
  const seen = new Set<string>();
  const objects: CanvasObject[] = [];

  for (const id of sequence) {
    const object = byId.get(id);
    if (!object || seen.has(id)) continue;
    seen.add(id);
    objects.push(object);
  }
  // Anything the ordering forgot still belongs on the canvas.
  for (const [id, object] of byId) {
    if (!seen.has(id)) objects.push(object);
  }

  const result: CanvasContents = { layers, objects };
  if (frames !== undefined) result.frames = frames;
  const background = edit.background ?? contents.background;
  if (background !== undefined) result.background = background;
  const inkColor = edit.inkColor ?? contents.inkColor;
  if (inkColor !== undefined) result.inkColor = inkColor;
  return result;
}

/**
 * The edit that writes `contents` onto a canvas that has nothing stored yet,
 * e.g. one restored from an archive whose contents only exist in its element's
 * `canvasConfig` metadata.
 */
export function seedCanvasEdit(contents: CanvasContents): CanvasEdit {
  return {
    layers: contents.layers,
    frames: contents.frames,
    background: contents.background,
    inkColor: contents.inkColor,
    upserts: contents.objects,
    order: contents.objects.map((o) => o.id),
  };
}

/**
 * Pick the contents of a canvas from what the provider holds and the element's
 * `canvasConfig` metadata. The synced contents win once they hold anything:
 * the metadata is only a seed for a canvas restored from an archive or
 * template, or written before contents moved out of the element.
 */
export function resolveCanvasContents(
  synced: CanvasContents | null,
  serialized: string | null | undefined,
): { contents: CanvasContents; needsSeed: boolean } {
  if (synced && (synced.layers.length > 0 || synced.objects.length > 0)) {
    return { contents: synced, needsSeed: false };
  }
  const seed = parseCanvasContents(serialized);
  if (seed && (seed.layers.length > 0 || seed.objects.length > 0)) {
    return { contents: seed, needsSeed: true };
  }
  return { contents: synced ?? emptyCanvasContents(), needsSeed: false };
}
