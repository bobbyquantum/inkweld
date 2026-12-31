import * as Y from 'yjs';

import { addTo, type Ids, itemsOf } from './undo-step';

export type SharedType = Y.AbstractType<unknown>;

/**
 * Brings deleted letters and nodes back.
 *
 * Yjs never revives a deleted item. What comes back is a new one with the same
 * content, and `redone` of the old one says where that begins. A step finds
 * what it is about by following these notes, see `newestIds`.
 *
 * A node that comes back has to be as complete as the one that was deleted. An
 * earlier step may want to bring back a word that was missing in it by then. So
 * a deleted item stands at the place of such a word in the new node as well.
 */
export class Renewal {
  constructor(
    private readonly transaction: Y.Transaction,
    /** What comes back. What else is kept is there for other steps. */
    private readonly back: Ids
  ) {}

  /**
   * Bring something back to the place where it was. `removed` is what this step
   * or its reversal has deleted.
   */
  bringBack(item: Y.Item, removed: Ids): void {
    const parent = item.parent as SharedType;
    if (item.parentSub === null) {
      this.renew(item, parent, item.left, item);
      return;
    }
    // If somebody else has set or removed the attribute meanwhile, that counts.
    const value = parent._map.get(item.parentSub)!;
    if (Y.isDeleted(removed, value.id)) this.renew(item, parent, value, null);
  }

  /** Bring back what stood in a node or a text, at the end of another one. */
  bringBackAll(from: SharedType, to: SharedType): void {
    let last = lastIn(to);
    for (const item of allIn(from)) {
      if (item.redone || !(this.isBack(item) || item.keep)) continue;
      if (item.parentSub === null) {
        last = this.renew(item, to, last, null);
      } else {
        const value = to._map.get(item.parentSub) ?? null;
        this.renew(item, to, value, null);
      }
    }
  }

  private renew(
    item: Y.Item,
    parent: SharedType,
    left: Y.Item | null,
    right: Y.Item | null
  ): Y.Item {
    const type = typeOf(item);
    const isBack = this.isBack(item);
    if (isBack && isText(item) && left && isLivingText(left)) {
      // The binding of the editor allows no two texts side by side.
      this.bringBackAll(type!, typeOf(left)!);
      return left;
    }
    const { doc } = this.transaction;
    const id = Y.createID(doc.clientID, Y.getState(doc.store, doc.clientID));
    const copy = new Y.Item(
      id,
      left,
      left?.lastId ?? null,
      right,
      right?.id ?? null,
      parent,
      item.parentSub,
      item.content.copy()
    );
    copy.integrate(this.transaction, 0);
    item.redone = id;
    if (type) this.bringBackAll(type, typeOf(copy)!);
    if (!isBack) {
      copy.delete(this.transaction);
      copy.keep = true;
    }
    return copy;
  }

  private isBack({ id }: Y.Item): boolean {
    return Y.isDeleted(this.back, id);
  }
}

/** Where letters and nodes are now, after all that was brought back. */
export function newestIds(transaction: Y.Transaction, ids: Ids): Ids {
  const found = Y.createDeleteSet();
  let older = ids;
  while (older.clients.size) {
    const newer = Y.createDeleteSet();
    for (const { redone, id, length } of itemsOf(transaction, older)) {
      addTo(redone ? newer : found, redone ?? id, length);
    }
    older = newer;
  }
  return Y.mergeDeleteSets([found]);
}

/**
 * Make one text of two that stand side by side, if this device has begun the
 * one on the right.
 *
 * This happens when two people begin to write in the same empty line. The
 * binding of the editor would do the same a moment later, but then no step
 * could find its words again.
 */
export function joinTexts({ doc, changed }: Y.Transaction): void {
  const parents = [...changed.keys()] as unknown[] as SharedType[];
  for (const { _start } of parents) {
    for (let item = _start; item; item = item.right) {
      const { left } = item;
      const isJoined =
        left &&
        isLivingText(left) &&
        isLivingText(item) &&
        item.id.client === doc.clientID;
      if (isJoined) joinWith(doc, item, typeOf(left)!);
    }
  }
}

function joinWith(doc: Y.Doc, text: Y.Item, other: SharedType): void {
  doc.transact(transaction => {
    text.delete(transaction);
    const deleted = Y.mergeDeleteSets([transaction.deleteSet]);
    for (const item of itemsOf(transaction, deleted)) item.keep = true;
    new Renewal(transaction, deleted).bringBackAll(typeOf(text)!, other);
  });
}

/** The node or the text that an item is, null for letters and attributes. */
export function typeOf({ content }: Y.Item): SharedType | null {
  return content instanceof Y.ContentType ? content.type : null;
}

function isText(item: Y.Item): boolean {
  return typeOf(item) instanceof Y.Text;
}

function isLivingText(item: Y.Item): boolean {
  return isText(item) && !item.deleted;
}

/** All that was ever in a node or a text: its attributes, then its content. */
function allIn({ _map, _start }: SharedType): Y.Item[] {
  const items: Y.Item[] = [];
  for (const newest of _map.values()) {
    const values: Y.Item[] = [];
    for (let value: Y.Item | null = newest; value; value = value.left) {
      values.unshift(value);
    }
    items.push(...values);
  }
  for (let item = _start; item; item = item.right) items.push(item);
  return items;
}

function lastIn({ _start }: SharedType): Y.Item | null {
  let last = _start;
  while (last?.right) last = last.right;
  return last;
}
