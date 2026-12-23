import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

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

/** A gradient with three stops. */
export const Default: Story = {};

/** No gradient chosen yet. */
export const Unset: Story = { args: { value: '' } };

/** The designer when it can't be used. */
export const Disabled: Story = { args: { disabled: true } };
