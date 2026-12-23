import { inject } from '@angular/core';
import { ProjectStateService } from '@services/project/project-state.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { storyApp } from '../../../../testing/stories/story-app';
import { TabInterfaceComponent } from './tab-interface.component';

/** Opens elements of the demo world as tabs; the last one is selected. */
const openTabs =
  (...elementIds: string[]) =>
  () => {
    const state = inject(ProjectStateService);
    state.openSystemTab('media');
    for (const id of elementIds) {
      const element = state.elements().find(e => e.id === id);
      if (element) state.openDocument(element);
    }
  };

const meta: Meta<TabInterfaceComponent> = {
  title: 'Project/Tab Bar',
  component: TabInterfaceComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<TabInterfaceComponent>;

/** Home, the media library and a few elements, the last one selected. */
export const Tabs: Story = {
  decorators: [
    storyApp({
      project: 'worldbuilding-demo',
      setup: openTabs(
        'doc-moonveil-accord',
        'folder-characters',
        'char-elara',
        'timeline-moonveil'
      ),
    }),
  ],
};

/** More tabs than fit: arrows scroll the bar to the selected one. */
export const Overflowing: Story = {
  decorators: [
    componentWrapperDecorator(
      story => `<div style="width: 640px">${story}</div>`
    ),
    storyApp({
      project: 'worldbuilding-demo',
      setup: openTabs(
        'doc-moonveil-accord',
        'char-elara',
        'char-theron',
        'loc-cloudspire',
        'org-church',
        'myth-first-accord',
        'char-mira'
      ),
    }),
  ],
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('button', { name: /scroll tabs left/i })
    ).toBeVisible();
  },
};

/** What a right click on a tab offers. */
export const ContextMenu: Story = {
  ...Tabs,
  play: async ({ canvas }) => {
    const tab = await canvas.findByTestId('tab-Characters');
    const { left, bottom } = tab.getBoundingClientRect();
    await userEvent.pointer({
      keys: '[MouseRight]',
      target: tab,
      coords: { clientX: left + 40, clientY: bottom - 8 },
    });
    await expect(await screen.findByTestId('tab-context-menu')).toBeVisible();
  },
};
