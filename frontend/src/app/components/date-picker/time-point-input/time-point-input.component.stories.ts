import { FANTASY_SEASONS_SYSTEM, GREGORIAN_SYSTEM } from '@models/time-system';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { storyApp } from '../../../../testing/stories/story-app';
import { TimePointInputComponent } from './time-point-input.component';

const meta: Meta<TimePointInputComponent> = {
  title: 'Components/Date Picker/Date Input',
  component: TimePointInputComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 520px">${story}</div>`
    ),
    storyApp(),
  ],
  args: {
    system: GREGORIAN_SYSTEM,
    units: ['1892', '4', '17'],
    readOnly: false,
    testIdPrefix: 'start',
    label: 'Start',
  },
};

export default meta;
type Story = StoryObj<TimePointInputComponent>;

/** A box for each part of the date, and a button that opens the picker. */
export const Default: Story = {};

/** An invented calendar has parts of its own. */
export const InventedCalendar: Story = {
  args: { system: FANTASY_SEASONS_SYSTEM, units: ['411', '3', '40'] },
};

/** A day that the month doesn't have. */
export const OutOfRange: Story = {
  args: { units: ['1892', '4', '99'] },
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole('alert')).toBeVisible();
  },
};

/** A viewer sees the date but can't change it. */
export const ReadOnly: Story = { args: { readOnly: true } };
