import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, userEvent } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { TagsTabComponent } from './tags-tab.component';

const meta: Meta<TagsTabComponent> = {
  title: 'Project/Tags Tab',
  component: TagsTabComponent,
  // The width the project settings give it.
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 900px; margin: 0 auto">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<TagsTabComponent>;

/** Every tag in the project and how many elements carry it. */
export const Default: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** A project without tags. */
export const Empty: Story = {
  decorators: [storyApp({ project: 'empty' })],
};

/** A search that matches no tag. */
export const NoMatch: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  play: async ({ canvas }) => {
    await userEvent.type(await canvas.findByRole('textbox'), 'shipwright');
    await expect(await canvas.findByTestId('tags-empty')).toBeVisible();
  },
};

/** The list on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};
