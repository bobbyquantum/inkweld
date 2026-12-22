/** The part of a tree element its position is read from. */
interface TreeElement {
  id: string;
  level: number;
}

/**
 * Direct children of a folder, in tree order. Read from the levels rather
 * than `parentId`, which older builds could leave stale after a move.
 */
export function childElementsOf<T extends TreeElement>(
  elements: readonly T[],
  folderId: string
): T[] {
  const index = elements.findIndex(e => e.id === folderId);
  if (index === -1) return [];

  const level = elements[index].level;
  const children: T[] = [];
  for (let i = index + 1; i < elements.length; i++) {
    if (elements[i].level <= level) break;
    if (elements[i].level === level + 1) children.push(elements[i]);
  }
  return children;
}
