/**
 * The project Trash: elements a writer deleted from the tree but can still
 * restore.
 *
 * Trashed elements leave the `elements` array of the project elements
 * document, so everything that lists the project (the tree, search, pickers,
 * publishing, MCP tools) stops showing them without a filter of its own.
 * They are kept, exactly as they were, in the document's `trash` Y.Map, one
 * entry per deleted subtree keyed by the id of its root. Documents, canvases,
 * relationships, tags and pins of a trashed element are left alone, so a
 * restore brings everything back.
 *
 * Builds that predate the Trash never read the map: to them a trashed element
 * looks deleted, and a restored one reappears. The sync protocol was
 * deliberately not bumped for it, so until such a build updates it may drop
 * links to a trashed element, as it would for a deleted one (editing a
 * relationship field that links to it, a canvas open with pins on it). It
 * never loses the element or its documents, and a bump would have stopped
 * every older build from syncing; see "The Trash" in the developer
 * architecture docs.
 *
 * No dependencies; nothing here touches Yjs, Angular or the DOM.
 */

/** Name of the top-level `Y.Map` of the project elements document holding the Trash. */
export const TRASH_MAP_KEY = 'trash';

/** The parts of a project element the Trash relies on. */
export interface TrashedElementRecord {
  id: string;
  level: number;
  parentId: string | null;
}

/** One deleted subtree, as stored in the Trash under its root's id. */
export interface TrashEntryRecord<
  E extends TrashedElementRecord = TrashedElementRecord,
> {
  /** Id of the subtree's root element (also the map key). */
  id: string;
  /** When it was moved to the Trash (ISO 8601). */
  trashedAt: string;
  /** Username of whoever moved it, when known. */
  trashedBy?: string;
  /** The root first, then its descendants in tree order, unchanged. */
  elements: E[];
  /** The root's parent when it was trashed (null at the project root). */
  parentId: string | null;
  /** The sibling just before the root, or null when it was the first child. */
  previousSiblingId: string | null;
  /** The root's position among its siblings. */
  siblingIndex: number;
}

const isNonNegativeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

const isIdOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

/** True when `value` has what restoring a trashed element needs. */
function isTrashedElementRecord(value: unknown): value is TrashedElementRecord {
  if (!value || typeof value !== 'object') return false;
  const element = value as Partial<TrashedElementRecord>;
  return (
    typeof element.id === 'string' &&
    isNonNegativeInteger(element.level) &&
    isIdOrNull(element.parentId)
  );
}

/**
 * True when `value` is a complete Trash entry: what a restore needs to put
 * the subtree back (levels, parents and placement), with the root first. An
 * entry missing any of it is ignored rather than restored into a broken tree.
 */
export function isTrashEntryRecord(value: unknown): value is TrashEntryRecord {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<TrashEntryRecord>;
  return (
    typeof entry.id === 'string' &&
    typeof entry.trashedAt === 'string' &&
    isIdOrNull(entry.parentId) &&
    isIdOrNull(entry.previousSiblingId) &&
    isNonNegativeInteger(entry.siblingIndex) &&
    Array.isArray(entry.elements) &&
    entry.elements.length > 0 &&
    entry.elements.every(isTrashedElementRecord) &&
    entry.elements[0].id === entry.id
  );
}

/** Every element in the given Trash entries (roots and descendants), by id. */
export function trashedElements<
  E extends TrashedElementRecord = TrashedElementRecord,
>(entries: Iterable<unknown>): Map<string, E> {
  const elements = new Map<string, E>();
  for (const entry of entries) {
    if (!isTrashEntryRecord(entry)) continue;
    for (const element of entry.elements) {
      elements.set(element.id, element as E);
    }
  }
  return elements;
}

/** The ids of every element in the given Trash entries (roots and descendants). */
export function trashedElementIds(entries: Iterable<unknown>): Set<string> {
  return new Set(trashedElements(entries).keys());
}
