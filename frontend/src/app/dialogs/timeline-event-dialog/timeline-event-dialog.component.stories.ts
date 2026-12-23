import { FANTASY_SEASONS_SYSTEM, type TimePoint } from '@models/time-system';
import { type TimelineTrack } from '@models/timeline.model';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  TimelineEventDialogComponent,
  type TimelineEventDialogData,
} from './timeline-event-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Timeline Event',
};

export default meta;
type Story = StoryObj;

const tracks: TimelineTrack[] = [
  { id: 'crown', name: 'The crown', color: '#8A2BE2', visible: true, order: 0 },
  { id: 'coast', name: 'The coast', color: '#20B2AA', visible: true, order: 1 },
];

const point = (...units: string[]): TimePoint => ({
  systemId: FANTASY_SEASONS_SYSTEM.id,
  units,
});

/** The dialog as the timeline opens it. */
const eventDialog = (event: TimelineEventDialogData['event']): Story => {
  const data: TimelineEventDialogData = {
    event,
    tracks,
    system: FANTASY_SEASONS_SYSTEM,
    defaultTrackId: 'crown',
  };
  return dialogStory(TimelineEventDialogComponent, { data });
};

/** A new event. */
export const New: Story = eventDialog(null);

/** An event that lasts for a while. */
export const Edit: Story = eventDialog({
  id: 'event-siege',
  trackId: 'coast',
  title: 'The siege of Saltmere',
  start: point('411', '3', '40'),
  end: point('412', '1', '8'),
  description:
    'The harbour is blockaded for a season and a half. Ends when the ice breaks up.',
});
