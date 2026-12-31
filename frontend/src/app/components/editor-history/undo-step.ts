import * as Y from 'yjs';

import { type LastingSelection } from './lasting-selection';

/** The letters and nodes of a shared text, as ranges of their ids. */
export type Ids = ReturnType<typeof Y.createDeleteSet>;

/** What was added to a text and deleted from it in one go. */
export class UndoStep {
  insertions: Ids = Y.createDeleteSet();
  deletions: Ids = Y.createDeleteSet();

  /** Where the cursor was, null when no editor has made the step. */
  before: LastingSelection | null = null;
  after: LastingSelection | null = null;

  /** Make everything that a transaction has changed a part of this step. */
  add(transaction: Y.Transaction): void {
    const { afterState, beforeState, deleteSet } = transaction;
    const inserted = Y.createDeleteSet();
    for (const [client, end] of afterState) {
      const clock = beforeState.get(client) ?? 0;
      if (end > clock) addTo(inserted, { client, clock }, end - clock);
    }
    this.insertions = Y.mergeDeleteSets([this.insertions, inserted]);
    this.deletions = Y.mergeDeleteSets([this.deletions, deleteSet]);
    // Yjs throws away what is deleted unless it is told to keep it. Nobody wants
    // back what this step has added itself.
    for (const item of itemsOf(transaction, deleteSet)) {
      item.keep ||= !Y.isDeleted(this.insertions, item.id);
    }
  }
}

export function addTo(ids: Ids, { client, clock }: Y.ID, len: number): void {
  const ranges = ids.clients.get(client) ?? [];
  ranges.push({ clock, len });
  ids.clients.set(client, ranges);
}

/**
 * The items that hold these letters and nodes, divided where a range begins
 * or ends. Those that Yjs has thrown away are missing.
 */
export function itemsOf(transaction: Y.Transaction, ids: Ids): Y.Item[] {
  const items: Y.Item[] = [];
  Y.iterateDeletedStructs(transaction, ids, item => {
    if (item instanceof Y.Item) items.push(item);
  });
  return items;
}
