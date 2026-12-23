import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { projectTab, storyApp } from '../../../../../testing/stories/story-app';
import { WorldbuildingTabComponent } from './worldbuilding-tab.component';

const meta: Meta<WorldbuildingTabComponent> = {
  title: 'Project/Worldbuilding Tab',
  component: WorldbuildingTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<WorldbuildingTabComponent>;

/** A place, under the breadcrumbs that lead to it. */
export const Location: Story = {
  decorators: [
    storyApp({
      project: 'worldbuilding-demo',
      route: { params: { tabId: 'loc-silverhollow' } },
    }),
  ],
  play: async ({ canvas }) => {
    await canvas.findByTestId('worldbuilding-editor');
  },
};

/** The tab was opened from a link to an element that is gone. */
export const NotFound: Story = {
  decorators: [
    storyApp({
      project: 'worldbuilding-empty',
      route: { params: { tabId: 'char-forgotten' } },
    }),
  ],
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/char-forgotten/)).toBeVisible();
  },
};
