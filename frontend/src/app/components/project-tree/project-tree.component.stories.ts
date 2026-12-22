import { inject } from '@angular/core';
import { ProjectStateService } from '@services/project/project-state.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, fireEvent, screen, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { ProjectTreeComponent } from './project-tree.component';

/** Open two folders and pin two elements. */
const arrange = () => {
  const state = inject(ProjectStateService);
  state.setExpanded('folder-chronicles', true);
  state.setExpanded('folder-characters', true);
  state.pinElement('doc-moonveil-accord');
  state.pinElement('deity-lunara');
};

const meta: Meta<ProjectTreeComponent> = {
  title: 'Project/Project Tree',
  component: ProjectTreeComponent,
  parameters: { layout: 'fullscreen' },
  // The size of the project sidebar.
  decorators: [
    componentWrapperDecorator(
      story => `<div style="width: 300px; height: 100dvh">${story}</div>`
    ),
  ],
  argTypes: {
    dense: { control: 'boolean' },
    showCollapseButton: { control: 'boolean' },
  },
  args: { showCollapseButton: true, dense: false },
};

export default meta;
type Story = StoryObj<ProjectTreeComponent>;

/** Pinned elements first, then the folders of the project. */
export const Default: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', setup: arrange })],
};

/** Rows closer together, for the dense layout. */
export const Dense: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', setup: arrange })],
  args: { dense: true },
};

/** What can be done with an element. */
export const ContextMenu: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', setup: arrange })],
  play: async ({ canvas }) => {
    const row = await canvas.findByTestId('element-The Moonveil Accord');
    const { left, top } = row.getBoundingClientRect();
    await fireEvent.contextMenu(row, { clientX: left + 80, clientY: top + 16 });
    await waitFor(() =>
      expect(screen.getByTestId('context-menu')).toBeVisible()
    );
  },
};

/** A project that has just been created. */
export const NewProject: Story = {
  decorators: [storyApp({ project: 'empty' })],
};

/** A viewer can browse but not add anything. */
export const ReadOnly: Story = {
  decorators: [
    storyApp({ project: 'worldbuilding-demo', readOnly: true, setup: arrange }),
  ],
};

/** While the project loads. */
export const Loading: Story = {
  decorators: [
    storyApp({
      setup: () => {
        inject(ProjectStateService).isLoading.set(true);
      },
    }),
  ],
};

/** The project couldn't be opened. */
export const Failed: Story = {
  decorators: [
    storyApp({
      setup: () => {
        inject(ProjectStateService).error.set('Failed to load project');
      },
    }),
  ],
};
