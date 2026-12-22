/**
 * Undo and redo for a timeline.
 *
 * Each step remembers the events, eras and tracks an edit changed, not the
 * whole timeline, so undoing never discards what a collaborator has added or
 * changed elsewhere since.
 */
import type { TimelineConfig } from '@models/timeline.model';

type ListKey = 'tracks' | 'events' | 'eras';
const LIST_KEYS: readonly ListKey[] = ['tracks', 'events', 'eras'];

interface ItemChange {
  readonly list: ListKey;
  readonly id: string;
  /** Null when the edit created the item. */
  readonly before: unknown;
  /** Null when the edit deleted the item. */
  readonly after: unknown;
}

export type TimelineEdit = readonly ItemChange[];

/** What changed between two versions of a timeline. */
export function diffTimeline(
  before: TimelineConfig,
  after: TimelineConfig
): TimelineEdit {
  return LIST_KEYS.flatMap(list => {
    const previous = new Map<string, unknown>(
      before[list].map(item => [item.id, item])
    );
    const next = new Map<string, unknown>(
      after[list].map(item => [item.id, item])
    );
    return [...new Set([...previous.keys(), ...next.keys()])]
      .map(id => ({
        list,
        id,
        before: previous.get(id) ?? null,
        after: next.get(id) ?? null,
      }))
      .filter(change => !sameItem(change.before, change.after));
  });
}

function sameItem(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** Apply an edit (`redo`) or take it back (`undo`). */
export function applyEdit(
  config: TimelineConfig,
  edit: TimelineEdit,
  direction: 'undo' | 'redo'
): TimelineConfig {
  const patch = <T extends { id: string }>(
    list: ListKey,
    items: readonly T[]
  ): T[] => {
    const result = [...items];
    for (const change of edit) {
      if (change.list !== list) continue;
      const target = (
        direction === 'undo' ? change.before : change.after
      ) as T | null;
      const index = result.findIndex(item => item.id === change.id);
      if (target && index >= 0) result[index] = target;
      else if (target) result.push(target);
      else if (index >= 0) result.splice(index, 1);
    }
    return result;
  };
  const tracks = patch('tracks', config.tracks);
  return {
    ...config,
    // A timeline always has a track.
    tracks: tracks.length > 0 ? tracks : config.tracks,
    events: patch('events', config.events),
    eras: patch('eras', config.eras),
  };
}
