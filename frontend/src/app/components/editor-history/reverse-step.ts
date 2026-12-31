import * as Y from 'yjs';

import { newestIds, Renewal, type SharedType, typeOf } from './renewal';
import { addTo, itemsOf, type UndoStep } from './undo-step';

/**
 * Take away what a step has added to a text, and bring back what it has
 * deleted.
 *
 * What others have written stays. So does a node that the step has added when
 * they have written in it.
 *
 * The UndoManager of Yjs isn't used for this. After a paragraph was deleted and
 * brought back it no longer finds the places of all letters, and an earlier
 * step then mixes up their order.
 */
export function reverseStep(
  transaction: Y.Transaction,
  text: Y.XmlFragment,
  { insertions, deletions }: UndoStep
): void {
  const added = newestIds(transaction, insertions);
  const deleted = newestIds(transaction, deletions);
  const isHere = (item: Y.Item) => Y.isParentOf(text as SharedType, item);

  const back = Y.createDeleteSet();
  const returning: Y.Item[] = [];
  for (const item of itemsOf(transaction, deleted)) {
    // What the step has both added and deleted was there neither before nor
    // after it.
    if (Y.isDeleted(added, item.id)) continue;
    addTo(back, item.id, item.length);
    // What stood in a deleted node comes back together with that.
    const { _item: node } = item.parent as SharedType;
    if (!node?.deleted && isHere(item)) returning.push(item);
  }

  const awaiting = new Set(returning.map(({ parent }) => parent));
  const leaving = itemsOf(transaction, added).filter(isHere);
  // The newest first, so that a node is empty when its turn comes.
  for (const item of leaving.reverse()) {
    const type = typeOf(item);
    const isNeeded = type && (type._length > 0 || awaiting.has(type));
    if (!isNeeded) item.delete(transaction);
  }

  const renewal = new Renewal(transaction, back);
  const removed = Y.mergeDeleteSets([deleted, transaction.deleteSet]);
  for (const item of returning) renewal.bringBack(item, removed);

  // Yjs notes where it has last looked into a text.
  for (const type of [...transaction.changed.keys()] as unknown[]) {
    const { _searchMarker } = type as SharedType;
    if (_searchMarker) _searchMarker.length = 0;
  }
}
