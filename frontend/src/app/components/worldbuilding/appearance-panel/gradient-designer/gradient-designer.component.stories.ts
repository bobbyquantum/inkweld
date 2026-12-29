import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, fn, userEvent, waitFor } from 'storybook/test';

import { GradientDesignerComponent } from './gradient-designer.component';

const meta: Meta<GradientDesignerComponent> = {
  title: 'Components/Gradient Designer',
  component: GradientDesignerComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 360px">${story}</div>`
    ),
  ],
  argTypes: {
    value: { control: 'text', description: 'A CSS gradient.' },
    disabled: { control: 'boolean' },
  },
  args: {
    value: 'linear-gradient(120deg, #1b3a4b 0%, #7d5a50 55%, #f0c987 100%)',
    disabled: false,
  },
};

export default meta;
type Story = StoryObj<GradientDesignerComponent>;

/** A gradient with three stops, each where the gradient has it. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const places = () =>
      [...canvasElement.querySelectorAll('.thumb')].map(thumb => {
        const { left, width } = thumb.getBoundingClientRect();
        const slider = thumb.closest('.slider')!.getBoundingClientRect();
        const room = slider.width - width;
        return Math.round(((left - slider.left) / room) * 100);
      });
    await waitFor(() => expect(places()).toEqual([0, 55, 100]));
  },
};

/** A colour typed key by key for the first stop. */
export const TypedColor: Story = {
  args: { valueChange: fn() },
  play: async ({ args, canvasElement }) => {
    const field = await waitFor(() => {
      const input =
        canvasElement.querySelector<HTMLInputElement>('input[name=color]');
      if (!input?.value) throw new Error('The colour field is not ready.');
      return input;
    });
    await userEvent.clear(field);
    await userEvent.type(field, '#ff0000');
    await expect(field).toHaveValue('#ff0000');
    await expect(args.valueChange).toHaveBeenLastCalledWith(
      'linear-gradient(120deg, #ff0000 0%, #7d5a50 55%, #f0c987 100%)'
    );
  },
};

/** No gradient chosen yet. */
export const Unset: Story = { args: { value: '' } };

/** The designer when it can't be used. */
export const Disabled: Story = { args: { disabled: true } };
