/**
 * Undo and redo for a timeline.
 *
 * Each step remembers the events, eras and tracks an edit changed, not the
 * whole timeline, and puts back only the properties it changed and that still
 * hold what it left there. An item it added is only taken away while nobody
 * else has changed it. So undoing never discards what a collaborator has
 * added or changed since, and never brings back what they have deleted.
 */
import type { TimelineConfig, TimelineEvent } from '@models/timeline.model';

type DatedItem = Partial<Pick<TimelineEvent, 'start' | 'end'>>;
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
  return a === b || stableJson(a) === stableJson(b);
}

/** JSON that doesn't depend on the order in which properties were set. */
function stableJson(item: unknown): string | undefined {
  return JSON.stringify(item, (_key, value: unknown) =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
        )
      : value
  );
}

/** Take one item in `items` from one version to the other. */
function applyChange<T extends { id: string }>(
  items: T[],
  id: string,
  from: T | null,
  target: T | null
): void {
  const index = items.findIndex(item => item.id === id);
  if (index < 0) {
    if (target && !from) items.push(target);
  } else if (!target) {
    // Once someone else has written in it, it is theirs as well.
    if (sameItem(items[index], from)) items.splice(index, 1);
  } else if (from) {
    items[index] = mergeItem(items[index], from, target);
  }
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
      applyChange(result, change.id, from, target);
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

/**
 * `current` with the properties that differ from `from` to `to` set to `to`,
 * except those that someone else has changed since they were set to `from`.
 */
function mergeItem<T extends object>(current: T, from: T, to: T): T {
  const result: Partial<T> = { ...current };
  const moved = !sameDates(current, from);
  for (const key of Object.keys({ ...from, ...to }) as (keyof T)[]) {
    if (sameItem(from[key], to[key])) continue;
    if (key === 'start' || key === 'end') {
      // Half a move would change how long an event lasts.
      if (moved) continue;
      result[key] = mergeDate(current[key], from[key], to[key]);
    } else if (sameItem(current[key], from[key])) {
      result[key] = to[key];
    }
    if (result[key] === undefined) delete result[key];
  }
  return result as T;
}

/** Merge one date; whether it is approximate may have changed on its own. */
function mergeDate<V>(current: V, from: V, to: V): V {
  return current && from && to ? mergeItem(current, from, to) : to;
}

/** Whether two versions of an event or era are at the same place in time. */
function sameDates(a: DatedItem, b: DatedItem): boolean {
  return (
    sameItem(a.start?.units, b.start?.units) &&
    sameItem(a.end?.units, b.end?.units)
  );
}
