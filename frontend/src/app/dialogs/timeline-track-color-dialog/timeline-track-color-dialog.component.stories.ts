import { TIMELINE_COLOR_PALETTE } from '@models/timeline.model';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  TimelineTrackColorDialogComponent,
  type TimelineTrackColorDialogData,
} from './timeline-track-color-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Timeline Track Color',
};

export default meta;
type Story = StoryObj;

const data: TimelineTrackColorDialogData = {
  name: 'The crown',
  color: TIMELINE_COLOR_PALETTE[0],
};

/** The dialog as a track's menu opens it. */
export const Default: Story = dialogStory(TimelineTrackColorDialogComponent, {
  data,
  width: '400px',
});
