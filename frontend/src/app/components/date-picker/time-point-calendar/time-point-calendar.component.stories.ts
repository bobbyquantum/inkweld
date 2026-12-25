import { FANTASY_SEASONS_SYSTEM, GREGORIAN_SYSTEM } from '@models/time-system';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { safeTick } from '@utils/timeline/viewport';

import { STORY_TIMELINE } from '../../../../testing/stories/story-timeline';
import { TimePointCalendarComponent } from './time-point-calendar.component';

const meta: Meta<TimePointCalendarComponent> = {
  title: 'Components/Date Picker/Calendar',
  component: TimePointCalendarComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 320px">${story}</div>`
    ),
  ],
  args: { system: GREGORIAN_SYSTEM, value: null },
};

export default meta;
type Story = StoryObj<TimePointCalendarComponent>;

/** The days of a month, with the chosen one marked. */
export const Days: Story = {
  args: {
    value: { systemId: GREGORIAN_SYSTEM.id, units: ['1892', '4', '17'] },
  },
};

/** Without a date it starts with the years. */
export const Years: Story = {};

/** An invented calendar. Dots mark days on which an event starts. */
export const InventedCalendar: Story = {
  // Ticks are bigints, which can't be story args
  render: () => ({
    props: {
      system: FANTASY_SEASONS_SYSTEM,
      value: STORY_TIMELINE.events[2].start,
      eventTicks: STORY_TIMELINE.events
        .map(event => safeTick(event.start, FANTASY_SEASONS_SYSTEM))
        .filter(tick => tick !== null),
    },
  }),
};
