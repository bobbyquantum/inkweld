import { type Element } from '@inkweld/index';
import { type TrashEntry } from '@models/trash';

/**
 * Pure planning for the project Trash. The element list is the flat,
 * tree-ordered `elements` array: an element's subtree is the run of
 * elements after it with a deeper `level`, and `order` is the index.
 */

/** What moving an element to the Trash produces. */
export interface MoveToTrashPlan {
  entry: TrashEntry;
  /** The element list without the trashed subtree. */
  elements: Element[];
}

/** What restoring a Trash entry produces. */
export interface RestorePlan {
  /** The element list with the subtree back in it. */
  elements: Element[];
  /** The restored root as it now is in the list. */
  root: Element;
  /** True when the original parent is gone and the root went to the project root. */
  movedToRoot: boolean;
}

/** End index (exclusive) of the subtree rooted at `index`. */
function subtreeEnd(elements: readonly Element[], index: number): number {
  const level = elements[index].level;
  let end = index + 1;
  while (end < elements.length && elements[end].level > level) end++;
  return end;
}

/** Indices of the direct children of the element at `parentIndex` (-1 = root). */
function childIndices(
  elements: readonly Element[],
  parentIndex: number
): number[] {
  const start = parentIndex + 1;
  const end =
    parentIndex < 0 ? elements.length : subtreeEnd(elements, parentIndex);
  const childLevel = parentIndex < 0 ? 0 : elements[parentIndex].level + 1;
  const indices: number[] = [];
  for (let i = start; i < end; i++) {
    if (elements[i].level === childLevel) indices.push(i);
  }
  return indices;
}

/** Index of the parent of the element at `index`, or -1 at the root. */
function parentIndexOf(elements: readonly Element[], index: number): number {
  const level = elements[index].level;
  for (let i = index - 1; i >= 0; i--) {
    if (elements[i].level < level) return i;
  }
  return -1;
}

function withOrder(elements: Element[]): Element[] {
  return elements.map((element, order) =>
    element.order === order ? element : { ...element, order }
  );
}

/**
 * Take `elementId` and its subtree out of `elements` and describe where it
 * was, so {@link planRestore} can put it back. Null when the element is not
 * in the list.
 */
export function planMoveToTrash(
  elements: readonly Element[],
  elementId: string,
  meta: { trashedAt: string; trashedBy?: string }
): MoveToTrashPlan | null {
  const index = elements.findIndex(e => e.id === elementId);
  if (index === -1) return null;

  const end = subtreeEnd(elements, index);
  const parentIndex = parentIndexOf(elements, index);
  const siblings = childIndices(elements, parentIndex);
  const siblingIndex = siblings.indexOf(index);
  const previous =
    siblingIndex > 0 ? elements[siblings[siblingIndex - 1]] : null;

  const entry: TrashEntry = {
    id: elementId,
    trashedAt: meta.trashedAt,
    ...(meta.trashedBy ? { trashedBy: meta.trashedBy } : {}),
    elements: elements.slice(index, end),
    parentId: parentIndex >= 0 ? elements[parentIndex].id : null,
    previousSiblingId: previous?.id ?? null,
    siblingIndex: Math.max(siblingIndex, 0),
  };

  const remaining = [...elements.slice(0, index), ...elements.slice(end)];
  return { entry, elements: withOrder(remaining) };
}

/**
 * Put a Trash entry back where it was: under its parent, after the sibling
 * it followed (or at its old position among the siblings when that one is
 * gone). With the parent gone too (deleted for good, or itself in the
 * Trash), the subtree goes to the end of the project root.
 *
 * Elements of the entry that are already in the list (a collaborator on an
 * older build wrote the list back) are not added twice. Null when the root
 * is already in the list.
 */
export function planRestore(
  elements: readonly Element[],
  entry: TrashEntry
): RestorePlan | null {
  const liveIds = new Set(elements.map(e => e.id));
  if (liveIds.has(entry.id)) return null;
  const [root] = entry.elements;

  const parentIndex =
    entry.parentId === null
      ? -1
      : elements.findIndex(e => e.id === entry.parentId);
  const movedToRoot = entry.parentId !== null && parentIndex === -1;
  const parent = parentIndex >= 0 ? elements[parentIndex] : null;

  const insertAt = movedToRoot
    ? elements.length
    : restoreIndex(elements, parentIndex, entry);

  const levelShift = (parent ? parent.level + 1 : 0) - root.level;
  const restored = entry.elements
    .filter(e => !liveIds.has(e.id))
    .map(e => ({
      ...e,
      level: e.level + levelShift,
      ...(e.id === root.id ? { parentId: parent?.id ?? null } : {}),
    }));

  const next = withOrder([
    ...elements.slice(0, insertAt),
    ...restored,
    ...elements.slice(insertAt),
  ]);
  return {
    elements: next,
    root: next[insertAt],
    movedToRoot,
  };
}

/** Where under the parent at `parentIndex` the entry's root goes back. */
function restoreIndex(
  elements: readonly Element[],
  parentIndex: number,
  entry: TrashEntry
): number {
  const siblings = childIndices(elements, parentIndex);
  const parentEnd =
    parentIndex < 0 ? elements.length : subtreeEnd(elements, parentIndex);

  if (entry.previousSiblingId === null) return parentIndex + 1;

  const previous = siblings.find(
    i => elements[i].id === entry.previousSiblingId
  );
  if (previous !== undefined) return subtreeEnd(elements, previous);

  return entry.siblingIndex < siblings.length
    ? siblings[entry.siblingIndex]
    : parentEnd;
}
