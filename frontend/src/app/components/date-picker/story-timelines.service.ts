import { computed, inject, Injectable } from '@angular/core';
import { ElementType } from '@inkweld/index';
import type { TimeSystem } from '@models/time-system';
import type {
  TimelineConfig,
  TimelineEra,
  TimelineEvent,
  TimelineTrack,
} from '@models/timeline.model';
import { ProjectStateService } from '@services/project/project-state.service';
import { TIMELINE_CONFIG_META_KEY } from '@services/timeline/timeline.service';
import { itemRange } from '@utils/timeline/viewport';

/** A timeline in the project, as date pickers show it. */
export interface StoryTimeline {
  id: string;
  name: string;
  systemId: string;
  tracks: readonly TimelineTrack[];
  events: readonly TimelineEvent[];
  eras: readonly TimelineEra[];
}

/** The project's timelines, read-only, for date pickers outside a timeline. */
@Injectable({ providedIn: 'root' })
export class StoryTimelinesService {
  private readonly projectState = inject(ProjectStateService);

  /**
   * What was read from each element last time. An unchanged timeline stays
   * the same object, so an open picker keeps its place while others edit.
   */
  private read = new Map<string, ReadTimeline>();

  /** Every timeline that has a calendar, in project order. */
  readonly timelines = computed<StoryTimeline[]>(() => {
    const seen = new Map<string, ReadTimeline>();
    const result: StoryTimeline[] = [];
    for (const element of this.projectState.elements()) {
      if (element.type !== ElementType.Timeline) continue;
      const text = element.metadata?.[TIMELINE_CONFIG_META_KEY];
      if (!text) continue;
      const { id, name } = element;
      const last = this.read.get(id);
      let timeline =
        last?.text === text ? last.timeline : readTimeline(id, name, text);
      if (timeline && timeline.name !== name) timeline = { ...timeline, name };
      seen.set(id, { text, timeline });
      if (timeline) result.push(timeline);
    }
    this.read = seen;
    return result;
  });

  /** Timelines in `system` that have an event or era to show. */
  withContent(system: TimeSystem): StoryTimeline[] {
    return this.timelines().filter(
      timeline =>
        timeline.systemId === system.id &&
        [...timeline.events, ...timeline.eras].some(
          item => itemRange(item, system) !== null
        )
    );
  }
}

interface ReadTimeline {
  readonly text: string;
  /** Null when it has no calendar yet, or can't be read. */
  readonly timeline: StoryTimeline | null;
}

function readTimeline(
  id: string,
  name: string,
  text: string
): StoryTimeline | null {
  const config = parseConfig(text);
  if (typeof config?.timeSystemId !== 'string' || !config.timeSystemId) {
    return null;
  }
  return {
    id,
    name,
    systemId: config.timeSystemId,
    tracks: listOf(config.tracks),
    events: listOf(config.events),
    eras: listOf(config.eras),
  };
}

function parseConfig(text: string): Partial<TimelineConfig> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? value : null;
  } catch {
    return null;
  }
}

/** The well-formed items of a stored list; anything else is dropped. */
function listOf<T extends { id: string }>(value: unknown): T[] {
  if (!Array.isArray(value)) return [];
  return (value as (T | null)[]).filter(
    (item): item is T => typeof item?.id === 'string'
  );
}
