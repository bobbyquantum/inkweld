import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { projectTab, storyApp } from '../../../../../testing/stories/story-app';
import { FolderTabComponent } from './folder-tab.component';

const meta: Meta<FolderTabComponent> = {
  title: 'Project/Folder Tab',
  component: FolderTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<FolderTabComponent>;

/** The three chapters of a manuscript. */
export const Manuscript: Story = {
  decorators: [
    storyApp({
      project: 'novel-demo',
      route: { params: { tabId: 'folder-manuscript' } },
    }),
  ],
};

/** A folder of scenes, with their status and synopses. */
export const Scenes: Story = {
  decorators: [
    storyApp({
      project: 'script-demo',
      route: { params: { tabId: 'folder-script' } },
    }),
  ],
};
