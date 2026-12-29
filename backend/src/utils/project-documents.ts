import { isTrashEntryRecord, TRASH_MAP_KEY } from '@inkweld/project-library';
import type * as Y from 'yjs';

/** Elements of these types have a document of their own, the others live in the tree. */
const TYPES_WITH_DOCUMENT: ReadonlySet<unknown> = new Set(['ITEM', 'WORLDBUILDING']);

/**
 * The ids of every document a project has according to its elements document:
 * that one first, then its chapters and worldbuilding entries. Those in the
 * Trash are among them, because they can be restored.
 *
 * `projectKey` is `username:slug`. Entries have no `worldbuilding:` in front:
 * only the app uses that, to name the copy it keeps on a device.
 */
export function listProjectDocuments(projectKey: string, elementsDoc: Y.Doc): string[] {
  const elements = elementsDoc.getArray<unknown>('elements').toArray();
  for (const entry of elementsDoc.getMap(TRASH_MAP_KEY).values()) {
    if (isTrashEntryRecord(entry)) elements.push(...entry.elements);
  }
  // An element can be stored twice while changes to it are unsettled.
  const ids = new Set(['elements']);
  for (const element of elements) {
    const { id, type } = (element ?? {}) as { id?: unknown; type?: unknown };
    if (typeof id === 'string' && TYPES_WITH_DOCUMENT.has(type)) ids.add(id);
  }
  return Array.from(ids, (id) => `${projectKey}:${id}`);
}
