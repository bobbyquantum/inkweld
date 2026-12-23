import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { ColorPickerComponent } from './color-picker.component';

const meta: Meta<ColorPickerComponent> = {
  title: 'Components/Color Picker',
  component: ColorPickerComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 360px">${story}</div>`
    ),
  ],
  argTypes: {
    value: { control: 'text', description: 'A `#rrggbb` colour.' },
    disabled: { control: 'boolean' },
  },
  args: { value: '#2b6777', disabled: false },
};

export default meta;
type Story = StoryObj<ColorPickerComponent>;

/** Choosing a colour. */
export const Default: Story = {};

/** No colour chosen yet. */
export const Unset: Story = { args: { value: '' } };

/** The picker when it can't be used. */
export const Disabled: Story = { args: { disabled: true } };
