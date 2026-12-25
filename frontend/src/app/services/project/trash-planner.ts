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
 *
 * `held` is the entry the Trash already has for this element, which the new
 * one replaces. A folder deleted while someone else renamed it comes back
 * without its contents, so what `held` still holds goes into the new entry.
 */
export function planMoveToTrash(
  elements: readonly Element[],
  elementId: string,
  meta: { trashedAt: string; trashedBy?: string },
  held?: TrashEntry
): MoveToTrashPlan | null {
  const index = elements.findIndex(e => e.id === elementId);
  if (index === -1) return null;

  const end = subtreeEnd(elements, index);
  const parentIndex = parentIndexOf(elements, index);
  const siblings = childIndices(elements, parentIndex);
  const siblingIndex = siblings.indexOf(index);
  const previous =
    siblingIndex > 0 ? elements[siblings[siblingIndex - 1]] : null;

  const subtree = elements.slice(index, end);
  const remaining = [...elements.slice(0, index), ...elements.slice(end)];
  const entry: TrashEntry = {
    id: elementId,
    trashedAt: meta.trashedAt,
    ...(meta.trashedBy ? { trashedBy: meta.trashedBy } : {}),
    elements: held ? withHeldContents(subtree, held, remaining) : subtree,
    parentId: parentIndex >= 0 ? elements[parentIndex].id : null,
    previousSiblingId: previous?.id ?? null,
    siblingIndex: Math.max(siblingIndex, 0),
  };

  return { entry, elements: withOrder(remaining) };
}

/** `subtree` with the contents of `held` that are nowhere in the project. */
function withHeldContents(
  subtree: Element[],
  held: TrashEntry,
  remaining: readonly Element[]
): Element[] {
  const elsewhere = new Set(remaining.map(e => e.id));
  /** The folders above, and the element that stands in for each of them. */
  const path: { oldLevel: number; standIn: Element }[] = [];
  const contents: Element[] = [];
  for (const element of held.elements) {
    while ((path.at(-1)?.oldLevel ?? -Infinity) >= element.level) path.pop();
    const parent = path.at(-1)?.standIn;
    let standIn = element;
    if (parent && elsewhere.has(element.id)) {
      // What it held goes up to the folder above.
      standIn = parent;
    } else {
      if (parent) {
        standIn = { ...element, level: parent.level + 1, parentId: parent.id };
      }
      contents.push(standIn);
    }
    path.push({ oldLevel: element.level, standIn });
  }
  const complete = planRestore(subtree, { ...held, elements: contents });
  return complete?.elements ?? subtree;
}

/**
 * Put a Trash entry back where it was: under its parent, after the sibling
 * it followed (or at its old position among the siblings when that one is
 * gone). With the parent gone too (deleted for good, or itself in the
 * Trash), the subtree goes to the end of the project root.
 *
 * Elements of the entry that are already in the list (a collaborator on an
 * older build wrote the list back) are not added twice. What the entry held
 * under such an element goes back under it where it now is, after its
 * current children, so every element's parent, level and position in the
 * list agree. That includes the root: when it came back without some of its
 * contents, only those are restored, under it. Null when nothing is missing.
 */
export function planRestore(
  elements: readonly Element[],
  entry: TrashEntry
): RestorePlan | null {
  const liveIds = new Set(elements.map(e => e.id));
  if (entry.elements.every(e => liveIds.has(e.id))) return null;
  const [root] = entry.elements;
  if (liveIds.has(root.id)) return restoreMissingContents(elements, entry);

  const parentIndex =
    entry.parentId === null
      ? -1
      : elements.findIndex(e => e.id === entry.parentId);
  const movedToRoot = entry.parentId !== null && parentIndex === -1;
  const parent = parentIndex >= 0 ? elements[parentIndex] : null;

  const insertAt = movedToRoot
    ? elements.length
    : restoreIndex(elements, parentIndex, entry);

  const [rootRun, ...anchoredRuns] = splitByLiveAncestor(entry, liveIds);
  const rootShift = (parent ? parent.level + 1 : 0) - root.level;
  const restoredRoot = rootRun.elements.map(e => ({
    ...e,
    level: e.level + rootShift,
    ...(e.id === root.id ? { parentId: parent?.id ?? null } : {}),
  }));

  let next = [
    ...elements.slice(0, insertAt),
    ...restoredRoot,
    ...elements.slice(insertAt),
  ];
  for (const run of anchoredRuns) {
    if (run.anchor) next = insertUnderLiveAnchor(next, run.anchor.id, run);
  }

  next = withOrder(next);
  return {
    elements: next,
    root: next.find(e => e.id === root.id) ?? next[insertAt],
    movedToRoot,
  };
}

/** Restore the parts of an entry whose root is already back in the tree. */
function restoreMissingContents(
  elements: readonly Element[],
  entry: TrashEntry
): RestorePlan {
  const liveIds = new Set(elements.map(e => e.id));
  let next = [...elements];
  // The root is live, so everything missing has a live ancestor.
  for (const run of splitByLiveAncestor(entry, liveIds)) {
    if (run.anchor) next = insertUnderLiveAnchor(next, run.anchor.id, run);
  }
  next = withOrder(next);
  return {
    elements: next,
    root: next.find(e => e.id === entry.id) ?? next[0],
    movedToRoot: false,
  };
}

/** Elements of an entry that go back under the same element. */
interface RestoreRun {
  /** The live element they go under; null for the entry's own root. */
  anchor: Element | null;
  /** Level the anchor had in the entry. */
  anchorLevel: number;
  /** Tree-ordered elements, with the levels they had in the entry. */
  elements: Element[];
}

/**
 * Split an entry's elements that are not live by their closest live
 * ancestor in the entry. The first run holds the root and everything with
 * no live ancestor; each further run, everything whose closest live
 * ancestor is that run's anchor.
 */
function splitByLiveAncestor(
  entry: TrashEntry,
  liveIds: ReadonlySet<string>
): RestoreRun[] {
  const rootRun: RestoreRun = {
    anchor: null,
    anchorLevel: entry.elements[0].level - 1,
    elements: [],
  };
  const runs = new Map<string, RestoreRun>();
  const ancestors: { element: Element; live: boolean }[] = [];

  for (const element of entry.elements) {
    while ((ancestors.at(-1)?.element.level ?? -Infinity) >= element.level) {
      ancestors.pop();
    }
    const live = liveIds.has(element.id);
    ancestors.push({ element, live });
    if (live) continue;

    const anchor = closestLive(ancestors);
    if (!anchor) {
      rootRun.elements.push(element);
      continue;
    }
    let run = runs.get(anchor.id);
    if (!run) {
      run = { anchor, anchorLevel: anchor.level, elements: [] };
      runs.set(anchor.id, run);
    }
    run.elements.push(element);
  }
  return [rootRun, ...runs.values()];
}

/** The closest ancestor on the stack that is already in the tree. */
function closestLive(
  ancestors: readonly { element: Element; live: boolean }[]
): Element | undefined {
  for (let i = ancestors.length - 1; i >= 0; i--) {
    if (ancestors[i].live) return ancestors[i].element;
  }
  return undefined;
}

/** Put a run back after the current children of its live anchor. */
function insertUnderLiveAnchor(
  elements: Element[],
  anchorId: string,
  run: RestoreRun
): Element[] {
  const anchorIndex = elements.findIndex(e => e.id === anchorId);
  if (anchorIndex === -1) return elements;
  const shift = elements[anchorIndex].level - run.anchorLevel;
  const end = subtreeEnd(elements, anchorIndex);
  return [
    ...elements.slice(0, end),
    ...run.elements.map(e => ({ ...e, level: e.level + shift })),
    ...elements.slice(end),
  ];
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
