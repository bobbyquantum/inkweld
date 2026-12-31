import {
  isTrashEntryRecord,
  type OrderedRow,
  readElementRows,
  TRASH_MAP_KEY,
} from '@inkweld/project-library';
import type * as Y from 'yjs';

import type { ActivityEventType } from '../db/schema/activity-events';

/** What the activity feed needs to know about a project's elements document. */
interface ElementsSnapshot {
  elements: Map<string, { name: string; type: string }>;
  /** Every element in the Trash, mapped to the root of the entry holding it. */
  trashRoots: Map<string, string>;
}

export interface ElementActivity {
  eventType: ActivityEventType;
  entityId: string;
  entityName: string | null;
  metadata: Record<string, unknown>;
}

/** Text of a field that should be a string; '' for anything that has none. */
function fieldText(value: unknown): string {
  if (typeof value === 'string') return value;
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
}

/** Read the element list and the Trash out of an elements document. */
function readElementsSnapshot(doc: Y.Doc): ElementsSnapshot {
  const elements: ElementsSnapshot['elements'] = new Map();
  for (const row of readElementRows(doc.getArray<OrderedRow>('elements'))) {
    const element = row as unknown as Record<string, unknown>;
    const id = fieldText(element.id);
    if (!id) continue;
    elements.set(id, { name: fieldText(element.name), type: fieldText(element.type) || 'ITEM' });
  }

  const trashRoots: ElementsSnapshot['trashRoots'] = new Map();
  for (const entry of doc.getMap(TRASH_MAP_KEY).values()) {
    if (!isTrashEntryRecord(entry)) continue;
    for (const element of entry.elements) trashRoots.set(element.id, entry.id);
  }
  return { elements, trashRoots };
}

/** Elements that are new or renamed; one restored from the Trash is new. */
function createdOrRenamed(prev: ElementsSnapshot, next: ElementsSnapshot): ElementActivity[] {
  const events: ElementActivity[] = [];
  for (const [id, element] of next.elements) {
    const entity = { entityId: id, entityName: element.name || null };
    const before = prev.elements.get(id);
    if (before) {
      if (before.name === element.name) continue;
      const metadata = { oldName: before.name, newName: element.name };
      events.push({ eventType: 'element_renamed', ...entity, metadata });
      continue;
    }
    const root = prev.trashRoots.get(id);
    // A root that was never in the Trash itself gets no event of its own, so an
    // element put back below it does.
    const rootIsBack = root !== undefined && !prev.elements.has(root);
    if (rootIsBack && isBelowRoot(id, root, next)) continue;
    const metadata = { elementType: element.type, ...(root ? { restored: true } : {}) };
    events.push({ eventType: 'element_created', ...entity, metadata });
  }
  return events;
}

/** Elements that are gone, to the Trash or for good. */
function deleted(prev: ElementsSnapshot, next: ElementsSnapshot): ElementActivity[] {
  const events: ElementActivity[] = [];
  for (const [id, element] of prev.elements) {
    if (next.elements.has(id)) continue;
    const root = next.trashRoots.get(id);
    if (isBelowRoot(id, root, prev)) continue;
    events.push({
      eventType: 'element_deleted',
      entityId: id,
      entityName: element.name || null,
      metadata: { elementType: element.type, ...(root ? { trashed: true } : {}) },
    });
  }
  return events;
}

/** Whether the element moved along with the subtree root that gets the event. */
function isBelowRoot(id: string, root: string | undefined, snapshot: ElementsSnapshot): boolean {
  return root !== undefined && root !== id && snapshot.elements.has(root);
}

/**
 * The activity events for the change from `prev` to `next`: elements created,
 * renamed and deleted. A move to or from the Trash is one event for the
 * subtree's root, flagged `trashed` or `restored` in the metadata, so the
 * feed doesn't report a restored folder as a run of new items.
 */
function elementActivityBetween(prev: ElementsSnapshot, next: ElementsSnapshot): ElementActivity[] {
  return [...createdOrRenamed(prev, next), ...deleted(prev, next)];
}

/**
 * Follow a project's tree. After every change of its elements or its Trash
 * `onChange` gets the origin of the change, and a function that tells what has
 * happened by it.
 *
 * The tree is read again after every change, also one that nobody has to be
 * told about: what an assistant or a repair did would otherwise be taken for
 * the work of the next person who changes something.
 */
export function watchElements(
  doc: Y.Doc,
  onChange: (origin: unknown, activity: () => ElementActivity[]) => void
): void {
  let known = readElementsSnapshot(doc);
  const look = (_event: unknown, { origin }: Y.Transaction) => {
    const before = known;
    const now = readElementsSnapshot(doc);
    known = now;
    onChange(origin, () => elementActivityBetween(before, now));
  };
  doc.getArray('elements').observe(look);
  doc.getMap(TRASH_MAP_KEY).observe(look);
}
