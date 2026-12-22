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
    if (!id) return;
    elements.set(id, { name: fieldText(element.name), type: fieldText(element.type) || 'ITEM' });
  });

  const trashRoots: ElementsSnapshot['trashRoots'] = new Map();
  for (const entry of doc.getMap(TRASH_MAP_KEY).values()) {
    if (!isTrashEntryRecord(entry)) continue;
    for (const element of entry.elements) trashRoots.set(element.id, entry.id);
  }
  return { elements, trashRoots };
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
  const events: ElementActivity[] = [];

  for (const [id, element] of next.elements) {
    const before = prev.elements.get(id);
    if (before) {
      if (before.name !== element.name) {
        events.push({
          eventType: 'element_renamed',
          entityId: id,
          entityName: element.name || null,
          metadata: { oldName: before.name, newName: element.name },
        });
      }
      continue;
    }
    const root = prev.trashRoots.get(id);
    if (root && root !== id && next.elements.has(root)) continue;
    events.push({
      eventType: 'element_created',
      entityId: id,
      entityName: element.name || null,
      metadata: { elementType: element.type, ...(root ? { restored: true } : {}) },
    });
  }

  for (const [id, element] of prev.elements) {
    if (next.elements.has(id)) continue;
    const root = next.trashRoots.get(id);
    if (root && root !== id && prev.elements.has(root)) continue;
    events.push({
      eventType: 'element_deleted',
      entityId: id,
      entityName: element.name || null,
      metadata: { elementType: element.type, ...(root ? { trashed: true } : {}) },
    });
  }

  return events;
}
