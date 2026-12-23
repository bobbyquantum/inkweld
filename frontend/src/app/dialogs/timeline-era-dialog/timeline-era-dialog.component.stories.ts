import { FANTASY_SEASONS_SYSTEM, type TimePoint } from '@models/time-system';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  TimelineEraDialogComponent,
  type TimelineEraDialogData,
} from './timeline-era-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Timeline Era',
  decorators: [storyApp()],
};

export default meta;
type Story = StoryObj;

const point = (...units: string[]): TimePoint => ({
  systemId: FANTASY_SEASONS_SYSTEM.id,
  units,
});

/** The dialog as the timeline opens it. */
const eraDialog = (data: Partial<TimelineEraDialogData> = {}): Story => {
  const config: TimelineEraDialogData = {
    era: null,
    system: FANTASY_SEASONS_SYSTEM,
    defaultStart: point('412', '1', '1'),
    defaultEnd: point('413', '1', '1'),
    defaultColor: '#4682B4',
    username: STORY_USER.username,
    slug: STORY_PROJECT_SLUG,
    ...data,
  };
  return dialogStory(TimelineEraDialogComponent, { data: config });
};

/** A new era, with the dates taken from the timeline. */
export const New: Story = eraDialog();

/** An era that exists already. */
export const Edit: Story = eraDialog({
  era: {
    id: 'era-long-winter',
    name: 'The Long Winter',
    start: point('398', '4', '12'),
    end: point('401', '1', '3'),
    color: '#9370DB',
  },
});
