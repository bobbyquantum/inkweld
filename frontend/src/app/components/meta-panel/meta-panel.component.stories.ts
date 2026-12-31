import { inject } from '@angular/core';
import { ProjectStateService } from '@services/project/project-state.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, userEvent } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { MetaPanelComponent } from './meta-panel.component';

type Story = StoryObj<MetaPanelComponent>;

const expand: Story['play'] = async ({ canvas }) => {
  await userEvent.click(await canvas.findByTestId('expand-panel-button'));
  await expect(
    await canvas.findByTestId('collapse-panel-button')
  ).toBeVisible();
};

const meta: Meta<MetaPanelComponent> = {
  title: 'Project/Meta Panel',
  component: MetaPanelComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [
    componentWrapperDecorator(
      story => `<div style="height: 100dvh; overflow: auto">${story}</div>`
    ),
  ],
  args: { documentId: 'char-elara', elementId: 'char-elara', isOpen: true },
};

export default meta;

/** Collapsed: an icon and a count for each kind of relationship. */
export const Collapsed: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** Every relationship of a character, grouped, with links from others last. */
export const Expanded: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  play: expand,
};

/** Her friend is in the Trash, and can be restored with this relationship. */
export const FriendInTrash: Story = {
  decorators: [
    storyApp({
      project: 'worldbuilding-demo',
      setup: async () => {
        await inject(ProjectStateService).moveToTrash('char-theron');
      },
    }),
  ],
  play: async context => {
    await expand(context);
    const friend = await context.canvas.findByRole('button', {
      name: /Theron Blackwood \(in the Trash\)/,
    });
    await expect(friend).toBeDisabled();
  },
};

/** An element that nothing is related to. */
export const NoRelationships: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { documentId: 'folder-magic', elementId: 'folder-magic' },
  play: expand,
};

/** What a viewer sees. */
export const ReadOnly: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', readOnly: true })],
  play: expand,
};
