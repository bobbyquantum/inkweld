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

  /** Parsed configs by their stored text, so unchanged ones parse once. */
  private parsed = new Map<string, Partial<TimelineConfig> | null>();

  /** Every timeline that has a calendar, in project order. */
  readonly timelines = computed<StoryTimeline[]>(() => {
    const seen = new Map<string, Partial<TimelineConfig> | null>();
    const result: StoryTimeline[] = [];
    for (const element of this.projectState.elements()) {
      if (element.type !== ElementType.Timeline) continue;
      const text = element.metadata?.[TIMELINE_CONFIG_META_KEY];
      if (!text) continue;
      const config = this.parsed.get(text) ?? parseConfig(text);
      seen.set(text, config);
      if (typeof config?.timeSystemId !== 'string' || !config.timeSystemId) {
        continue;
      }
      result.push({
        id: element.id,
        name: element.name,
        systemId: config.timeSystemId,
        tracks: listOf(config.tracks),
        events: listOf(config.events),
        eras: listOf(config.eras),
      });
    }
    this.parsed = seen;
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
