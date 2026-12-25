import { TIMELINE_COLOR_PALETTE } from '@models/timeline.model';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { userEvent } from 'storybook/test';

import { TimelineColorPickerComponent } from './timeline-color-picker.component';

const meta: Meta<TimelineColorPickerComponent> = {
  title: 'Components/Timeline Color Picker',
  component: TimelineColorPickerComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 420px">${story}</div>`
    ),
  ],
  args: { value: TIMELINE_COLOR_PALETTE[2], disabled: false, inherited: '' },
};

export default meta;
type Story = StoryObj<TimelineColorPickerComponent>;

/** The colours that suit both themes, with one chosen. */
export const Default: Story = {};

/** An event uses the colour of its track until it gets one of its own. */
export const FromTrack: Story = {
  args: { value: '', inherited: TIMELINE_COLOR_PALETTE[0] },
};

/** Any other colour, chosen under the palette button. */
export const Custom: Story = {
  args: { value: '#8a2be2' },
  play: async ({ canvas }) => {
    const custom = await canvas.findByTestId('timeline-color-custom');
    if (custom.getAttribute('aria-expanded') !== 'true') {
      await userEvent.click(custom);
    }
  },
};

/** When the colour can't be changed. */
export const Disabled: Story = { args: { disabled: true } };
