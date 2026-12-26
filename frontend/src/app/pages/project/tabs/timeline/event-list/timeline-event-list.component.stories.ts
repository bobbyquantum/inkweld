import { TIMELINE_COLOR_PALETTE } from '@models/timeline.model';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, userEvent } from 'storybook/test';

import { type TimelineItemDetails } from '../item-card/timeline-item-card.component';
import { TimelineEventListComponent } from './timeline-event-list.component';

const items: TimelineItemDetails[] = [
  {
    kind: 'event',
    id: 'coronation',
    title: 'Coronation of Ysolde',
    date: 'Y408 Summer/1',
    color: TIMELINE_COLOR_PALETTE[0],
    trackName: 'The crown',
  },
  {
    kind: 'era',
    id: 'war',
    title: 'The Tide War',
    date: 'Y410 Spring/1 – Y412 Summer/15',
    color: TIMELINE_COLOR_PALETTE[3],
  },
  {
    kind: 'event',
    id: 'siege',
    title: 'The siege of Saltmere',
    date: 'Y411 Autumn/40 – Y412 Spring/8',
    color: TIMELINE_COLOR_PALETTE[1],
    trackName: 'The coast',
  },
];

const meta: Meta<TimelineEventListComponent> = {
  title: 'Project/Timeline Event List',
  component: TimelineEventListComponent,
  decorators: [
    componentWrapperDecorator(
      story =>
        `<div style="display: grid; width: 320px; height: 420px">${story}</div>`
    ),
  ],
  args: { items, selectedId: null },
};

export default meta;
type Story = StoryObj<TimelineEventListComponent>;

/** Everything on the timeline in order, with the open event marked. */
export const Default: Story = { args: { selectedId: 'siege' } };

/** A timeline without events. */
export const Empty: Story = { args: { items: [] } };

/** A search that finds nothing. */
export const NoMatches: Story = {
  play: async ({ canvas }) => {
    const search = await canvas.findByTestId('timeline-list-search');
    await userEvent.type(search, 'dragon');
    await expect(
      await canvas.findByTestId('timeline-list-empty')
    ).toBeVisible();
  },
};
