import { FANTASY_SEASONS_SYSTEM, unitStartTick } from '@models/time-system';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { STORY_TIMELINE } from '../../../../../../testing/stories/story-timeline';
import { TimelineOverviewComponent } from './timeline-overview.component';

const meta: Meta<TimelineOverviewComponent> = {
  title: 'Project/Timeline Overview',
  component: TimelineOverviewComponent,
};

export default meta;
type Story = StoryObj<TimelineOverviewComponent>;

/** The whole timeline in small, with a frame around the part in view. */
export const Default: Story = {
  // Ticks are bigints, which can't be story args
  render: () => ({
    props: {
      system: FANTASY_SEASONS_SYSTEM,
      events: STORY_TIMELINE.events,
      eras: STORY_TIMELINE.eras,
      tracks: STORY_TIMELINE.tracks,
      visible: {
        start: unitStartTick(FANTASY_SEASONS_SYSTEM, ['410']),
        end: unitStartTick(FANTASY_SEASONS_SYSTEM, ['412']),
      },
    },
  }),
};
