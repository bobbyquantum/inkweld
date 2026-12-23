import { type StoryTimeline } from '@components/date-picker/story-timelines.service';
import { FANTASY_SEASONS_SYSTEM, type TimePoint } from '@models/time-system';
import { TIMELINE_COLOR_PALETTE } from '@models/timeline.model';

/** A date in the calendar of {@link STORY_TIMELINE}. */
export const storyDate = (...units: string[]): TimePoint => ({
  systemId: FANTASY_SEASONS_SYSTEM.id,
  units,
});

/** A small timeline, for components that take its parts as inputs. */
export const STORY_TIMELINE: StoryTimeline = {
  id: 'timeline-saltmere',
  name: 'Saltmere Chronicle',
  systemId: FANTASY_SEASONS_SYSTEM.id,
  tracks: [
    {
      id: 'crown',
      name: 'The crown',
      color: TIMELINE_COLOR_PALETTE[0],
      visible: true,
      order: 0,
    },
    {
      id: 'coast',
      name: 'The coast',
      color: TIMELINE_COLOR_PALETTE[1],
      visible: true,
      order: 1,
    },
  ],
  events: [
    {
      id: 'coronation',
      trackId: 'crown',
      title: 'Coronation of Ysolde',
      start: storyDate('408', '2', '1'),
    },
    {
      id: 'siege',
      trackId: 'coast',
      title: 'The siege of Saltmere',
      start: storyDate('411', '3', '40'),
      end: storyDate('412', '1', '8'),
    },
    {
      id: 'treaty',
      trackId: 'crown',
      title: 'The Harbour Treaty',
      start: storyDate('412', '2', '15'),
    },
  ],
  eras: [
    {
      id: 'war',
      name: 'The Tide War',
      start: storyDate('410', '1', '1'),
      end: storyDate('412', '2', '15'),
      color: TIMELINE_COLOR_PALETTE[3],
    },
  ],
};
