import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { TemplatesTabComponent } from './templates-tab.component';

const meta: Meta<TemplatesTabComponent> = {
  title: 'Project/Templates Tab',
  component: TemplatesTabComponent,
  // The width the project settings give it.
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 900px; margin: 0 auto">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<TemplatesTabComponent>;

/** The element templates of a worldbuilding project. */
export const Default: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** A project without templates. */
export const Empty: Story = {
  decorators: [storyApp({ project: 'empty' })],
};

/** A search that matches no template. */
export const NoMatch: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  play: async ({ canvas }) => {
    await userEvent.type(await canvas.findByRole('textbox'), 'shipwright');
    await waitFor(() =>
      expect(canvas.queryByTestId('templates-list')).not.toBeInTheDocument()
    );
  },
};

/** A viewer can open templates but not add, copy or delete them. */
export const ReadOnly: Story = {
  decorators: [storyApp({ project: 'script-demo', readOnly: true })],
};

/** The list on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'script-demo' })],
};
