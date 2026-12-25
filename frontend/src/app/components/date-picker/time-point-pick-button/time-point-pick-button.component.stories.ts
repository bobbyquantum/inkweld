import { FANTASY_SEASONS_SYSTEM, GREGORIAN_SYSTEM } from '@models/time-system';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { storyApp } from '../../../../testing/stories/story-app';
import { TimePointPickButtonComponent } from './time-point-pick-button.component';

const meta: Meta<TimePointPickButtonComponent> = {
  title: 'Components/Date Picker/Pick Button',
  component: TimePointPickButtonComponent,
  decorators: [storyApp()],
  args: {
    systems: [GREGORIAN_SYSTEM, FANTASY_SEASONS_SYSTEM],
    systemId: GREGORIAN_SYSTEM.id,
    value: { systemId: GREGORIAN_SYSTEM.id, units: ['1892', '4', '17'] },
    allowCirca: true,
    allowClear: true,
    disabled: false,
    label: 'Pick a date for Born',
  },
};

export default meta;
type Story = StoryObj<TimePointPickButtonComponent>;

/** The button as it sits in a date field. */
export const Closed: Story = {};

/** When the date can't be changed. */
export const Disabled: Story = { args: { disabled: true } };

/** Clicking it opens the picker beside it. */
export const Open: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('date-pick'));
    await expect(await screen.findByTestId('date-picker-panel')).toBeVisible();
  },
};
