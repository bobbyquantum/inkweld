import {
  FANTASY_SEASONS_SYSTEM,
  GREGORIAN_SYSTEM,
  type TimeSystem,
} from '@models/time-system';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent, within } from 'storybook/test';

import { storyApp } from '../../../../testing/stories/story-app';
import { TimePointPickerPanelComponent } from './time-point-picker-panel.component';

/** The demo project's own calendar, which its timeline uses. */
const MOONVEIL: TimeSystem = {
  id: 'moonveil-reckoning',
  name: 'Moonveil Reckoning',
  isBuiltIn: false,
  unitLabels: ['Cycle', 'Moon', 'Night'],
  subdivisions: [13, 28],
  format: 'C{u0} M{u1} N{u2}',
  parseSeparator: '-',
};

const meta: Meta<TimePointPickerPanelComponent> = {
  title: 'Components/Date Picker/Panel',
  component: TimePointPickerPanelComponent,
  args: {
    systems: [GREGORIAN_SYSTEM],
    systemId: GREGORIAN_SYSTEM.id,
    value: { systemId: GREGORIAN_SYSTEM.id, units: ['1892', '4', '17'] },
    allowCirca: true,
    allowClear: true,
    label: 'Pick a date for Born',
  },
};

export default meta;
type Story = StoryObj<TimePointPickerPanelComponent>;

/** The dates of one calendar. */
export const Calendar: Story = { decorators: [storyApp()] };

/** With several calendars it also asks which one to use. */
export const SeveralCalendars: Story = {
  ...Calendar,
  args: { systems: [GREGORIAN_SYSTEM, FANTASY_SEASONS_SYSTEM] },
};

/** A date can also be picked among the events of the project's timelines. */
export const Timeline: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: {
    systems: [MOONVEIL],
    systemId: MOONVEIL.id,
    value: { systemId: MOONVEIL.id, units: ['1220', '6', '1'] },
  },
  play: async ({ canvas }) => {
    const tab = await canvas.findByTestId('date-picker-tab-timeline');
    await userEvent.click(within(tab).getByRole('radio'));
    await expect(await canvas.findByTestId('date-timeline-area')).toBeVisible();
  },
};
