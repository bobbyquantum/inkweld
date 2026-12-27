import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, fn, userEvent, waitFor } from 'storybook/test';

import { ColorSwatchesComponent } from './color-swatches.component';

const meta: Meta<ColorSwatchesComponent> = {
  title: 'Components/Color Swatches',
  component: ColorSwatchesComponent,
  tags: ['autodocs'],
  decorators: [
    componentWrapperDecorator(
      story => `<div style="width: 300px">${story}</div>`
    ),
  ],
  argTypes: { selectedColor: { control: 'text' } },
  args: { selectedColor: '#1E88E5', allowGradient: false },
};

export default meta;
type Story = StoryObj<ColorSwatchesComponent>;

/** The preset colours, with the current one ticked. */
export const Default: Story = {};

/** A pale colour selected. */
export const PaleColor: Story = { args: { selectedColor: '#FFFFFF' } };

/** The full picker, opened for a colour that isn't one of the presets. */
export const CustomColor: Story = {
  args: { selectedColor: '#6B4F3A' },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByTestId('custom-color-toggle'));
    await expect(canvas.getByTestId('custom-color-picker')).toBeVisible();
  },
};

/** Shape fills can also be a gradient. */
export const Gradient: Story = {
  args: {
    allowGradient: true,
    selectedColor: 'linear-gradient(135deg, #1b2a4a 0%, #c06c84 100%)',
  },
};

/** The first gradient, made of the current colour, is there to be used. */
export const FirstGradient: Story = {
  args: { allowGradient: true, colorChange: fn() },
  play: async ({ args, canvas, canvasElement }) => {
    await userEvent.click(canvas.getByTestId('color-mode-gradient'));
    await expect(args.colorChange).toHaveBeenCalledExactlyOnceWith(
      'linear-gradient(90deg, #1E88E5 0%, #000000 100%)'
    );
    await waitFor(() =>
      expect(canvasElement.querySelector('input[name=color]')).toHaveValue(
        '#1e88e5'
      )
    );
  },
};
