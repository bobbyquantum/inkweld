import { TIMELINE_COLOR_PALETTE } from '@models/timeline.model';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { TimelineItemCardComponent } from './timeline-item-card.component';

const meta: Meta<TimelineItemCardComponent> = {
  title: 'Project/Timeline Item Card',
  component: TimelineItemCardComponent,
  args: {
    canWrite: true,
    item: {
      kind: 'event',
      id: 'siege',
      title: 'The siege of Saltmere',
      date: 'Y411 Autumn/40 – Y412 Spring/8',
      color: TIMELINE_COLOR_PALETTE[1],
      trackName: 'The coast',
      description:
        'The harbour is blockaded for a season and a half. Ends when the ice breaks up.',
      linkedElementName: 'Saltmere',
    },
  },
};

export default meta;
type Story = StoryObj<TimelineItemCardComponent>;

/** An event that is linked to an element. */
export const Event: Story = {};

/** An era has no track and can't be duplicated. */
export const Era: Story = {
  args: {
    item: {
      kind: 'era',
      id: 'war',
      title: 'The Tide War',
      date: 'Y410 Spring/1 – Y412 Summer/15',
      color: TIMELINE_COLOR_PALETTE[3],
    },
  },
};

/** A viewer can read it and zoom to it. */
export const ReadOnly: Story = { args: { canWrite: false } };
