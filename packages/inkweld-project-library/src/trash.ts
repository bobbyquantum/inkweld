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
 * looks deleted, and a restored one reappears.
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
export interface TrashEntryRecord<E extends TrashedElementRecord = TrashedElementRecord> {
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

/** True when `value` has the shape of a Trash entry. */
export function isTrashEntryRecord(value: unknown): value is TrashEntryRecord {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<TrashEntryRecord>;
  return (
    typeof entry.id === 'string' &&
    typeof entry.trashedAt === 'string' &&
    Array.isArray(entry.elements) &&
    entry.elements.length > 0 &&
    entry.elements.every(
      (e) => !!e && typeof e === 'object' && typeof (e as { id?: unknown }).id === 'string'
    ) &&
    entry.elements[0].id === entry.id
  );
}

/** The ids of every element in the given Trash entries (roots and descendants). */
export function trashedElementIds(entries: Iterable<unknown>): Set<string> {
  const ids = new Set<string>();
  for (const entry of entries) {
    if (!isTrashEntryRecord(entry)) continue;
    for (const element of entry.elements) ids.add(element.id);
  }
  return ids;
}
