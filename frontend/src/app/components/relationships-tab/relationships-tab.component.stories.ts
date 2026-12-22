import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { RelationshipsTabComponent } from './relationships-tab.component';

const meta: Meta<RelationshipsTabComponent> = {
  title: 'Project/Relationships Tab',
  component: RelationshipsTabComponent,
  // The width the project settings give it.
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 900px; margin: 0 auto">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<RelationshipsTabComponent>;

/** The relationship types of a project, sorted by category. */
export const Default: Story = {
  decorators: [storyApp({ project: 'script-demo' })],
};

/** Types that belong to a template field can't be edited here. */
export const ManagedByFields: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  play: async ({ canvas }) => {
    await userEvent.type(await canvas.findByRole('textbox'), 'children');
    await waitFor(() =>
      expect(canvas.getAllByTestId('type-field-managed-badge')).toHaveLength(2)
    );
  },
};

/** A project without relationship types. */
export const Empty: Story = {
  decorators: [storyApp({ project: 'empty' })],
};

/** A search that matches no type. */
export const NoMatch: Story = {
  decorators: [storyApp({ project: 'script-demo' })],
  play: async ({ canvas }) => {
    await userEvent.type(await canvas.findByRole('textbox'), 'nemesis');
    await waitFor(() =>
      expect(
        canvas.queryByTestId('relationship-types-list')
      ).not.toBeInTheDocument()
    );
  },
};

/** The list on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'script-demo' })],
};
