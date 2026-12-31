import { type Element } from '@inkweld/index';
import {
  isTrashEntryRecord,
  joinRows,
  TRASH_MAP_KEY,
  type TrashEntryRecord,
  uniqueRows,
} from '@inkweld/project-library';
import type * as Y from 'yjs';

export { TRASH_MAP_KEY };

/**
 * A subtree in the project Trash. Its elements are out of the project's
 * `elements` array, so nothing that lists the project shows them; see
 * `@inkweld/project-library`'s `trash.ts` for the storage.
 */
export type TrashEntry = TrashEntryRecord<Element>;

/**
 * One write to the Trash. `elements`, when given, replaces the element list
 * in the same transaction, so a move to or from the Trash never shows an
 * element in both places or in neither.
 */
export interface TrashChange {
  elements?: Element[];
  /** Entries to add or replace (keyed by `id`). */
  put?: TrashEntry[];
  /** Ids of entries to drop. */
  remove?: string[];
}

/** The valid entries among the values of the Trash map, newest first. */
export function readTrashEntries(values: Iterable<unknown>): TrashEntry[] {
  const entries: TrashEntry[] = [];
  for (const value of values) {
    if (isTrashEntryRecord(value)) entries.push(value as TrashEntry);
  }
  return sortTrashEntries(entries);
}

/** The entries after `change`, newest first. */
export function applyTrashChange(
  entries: readonly TrashEntry[],
  change: TrashChange
): TrashEntry[] {
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  for (const id of change.remove ?? []) byId.delete(id);
  for (const entry of change.put ?? []) byId.set(entry.id, entry);
  return sortTrashEntries([...byId.values()]);
}

function sortTrashEntries(entries: TrashEntry[]): TrashEntry[] {
  return entries.sort((a, b) => b.trashedAt.localeCompare(a.trashedAt));
}

/** Says which stored document an element has: its id and its type. */
const documentKey = (element: Element): string =>
  `${element.type}:${element.id}`;

/**
 * The elements of a project elements document, for syncing their documents.
 * While two people's changes to one element are unsettled it can be stored
 * twice, and copies that disagree on its type are both listed.
 */
export function elementsWithDocuments(doc: Y.Doc): Element[] {
  return joinRows(doc.getArray<Element>('elements').toArray(), documentKey);
}

/**
 * Like {@link elementsWithDocuments}, those in the Trash included: for copying
 * a project's documents, which must keep the trashed ones so they can still
 * be restored.
 */
export function elementsIncludingTrash(doc: Y.Doc): Element[] {
  const trashed = readTrashEntries(
    doc.getMap<unknown>(TRASH_MAP_KEY).values()
  ).flatMap(entry => entry.elements);
  // An element can be in both, when a stale write put it back in the tree.
  return uniqueRows([...elementsWithDocuments(doc), ...trashed], documentKey);
}
