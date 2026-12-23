import { isTrashEntryRecord, TRASH_MAP_KEY } from '@inkweld/project-library';
import type * as Y from 'yjs';

import type { ActivityEventType } from '../db/schema/activity-events';

/** What the activity feed needs to know about a project's elements document. */
export interface ElementsSnapshot {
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
export function readElementsSnapshot(doc: Y.Doc): ElementsSnapshot {
  const elements: ElementsSnapshot['elements'] = new Map();
  doc.getArray('elements').forEach((value) => {
    if (!value || typeof value !== 'object') return;
    const element = value as Record<string, unknown>;
    const id = fieldText(element.id);
    // Of two rows with one id, the first is the one the app shows.
    if (!id || elements.has(id)) return;
    elements.set(id, { name: fieldText(element.name), type: fieldText(element.type) || 'ITEM' });
  });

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
export function elementActivityBetween(
  prev: ElementsSnapshot,
  next: ElementsSnapshot
): ElementActivity[] {
  return [...createdOrRenamed(prev, next), ...deleted(prev, next)];
}
