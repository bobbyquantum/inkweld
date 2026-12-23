import { FANTASY_SEASONS_SYSTEM } from '@models/time-system';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import {
  STORY_TIMELINE,
  storyDate,
} from '../../../../testing/stories/story-timeline';
import { TimePointTimelineComponent } from './time-point-timeline.component';

const meta: Meta<TimePointTimelineComponent> = {
  title: 'Components/Date Picker/Timeline',
  component: TimePointTimelineComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 560px">${story}</div>`
    ),
  ],
  args: {
    system: FANTASY_SEASONS_SYSTEM,
    timelines: [STORY_TIMELINE],
    value: null,
  },
};

export default meta;
type Story = StoryObj<TimePointTimelineComponent>;

/** Nothing picked yet: the whole timeline is in view. */
export const Default: Story = {};

/** The chosen date, marked between the events. */
export const WithDate: Story = {
  args: { value: storyDate('411', '1', '20') },
};

/** A project with several timelines in this calendar asks which to show. */
export const SeveralTimelines: Story = {
  args: {
    timelines: [
      STORY_TIMELINE,
      { ...STORY_TIMELINE, id: 'timeline-north', name: 'The Northern Isles' },
    ],
  },
};
