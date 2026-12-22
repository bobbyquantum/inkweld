/**
 * Undo and redo for a timeline.
 *
 * Each step remembers the events, eras and tracks an edit changed, not the
 * whole timeline, and puts back only the properties it changed, so undoing
 * never discards what a collaborator has added or changed elsewhere since.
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
      const [from, target] = (
        direction === 'undo'
          ? [change.after, change.before]
          : [change.before, change.after]
      ) as [T | null, T | null];
      const index = result.findIndex(item => item.id === change.id);
      if (target && index >= 0) {
        result[index] = mergeItem(result[index], from, target);
      } else if (target) result.push(target);
      else if (index >= 0) result.splice(index, 1);
    }
    return result;
  };
  const events = patch('events', config.events);
  const tracks = patch('tracks', config.tracks);
  // A track that a collaborator has put events on meanwhile stays.
  const used = new Set(events.map(event => event.trackId));
  const kept = config.tracks.filter(
    track => used.has(track.id) && !tracks.some(t => t.id === track.id)
  );
  const allTracks = [...tracks, ...kept];
  // A timeline always has a track.
  if (allTracks.length === 0) allTracks.push(...config.tracks);
  const trackIds = new Set(allTracks.map(track => track.id));
  return {
    ...config,
    tracks: allTracks,
    // An event that comes back after its track was deleted moves to another.
    events: events.map(event =>
      trackIds.has(event.trackId)
        ? event
        : { ...event, trackId: allTracks[0].id }
    ),
    eras: patch('eras', config.eras),
  };
}

/** `current` with the properties that differ from `from` to `to` set to `to`. */
function mergeItem<T extends object>(current: T, from: T | null, to: T): T {
  if (!from) return to;
  const result: Partial<T> = { ...current };
  for (const key of Object.keys({ ...from, ...to }) as (keyof T)[]) {
    if (sameItem(from[key], to[key])) continue;
    if (to[key] === undefined) delete result[key];
    else result[key] = to[key];
  }
  return result as T;
}
