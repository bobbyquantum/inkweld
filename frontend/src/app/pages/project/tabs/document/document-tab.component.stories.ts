import {
  type Decorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import {
  projectTab,
  storyApp,
  type StoryAppOptions,
} from '../../../../../testing/stories/story-app';
import { DocumentTabComponent } from './document-tab.component';

/** The page of a document of a demo project. */
const documentTab = (elementId: string, options: StoryAppOptions): Decorator =>
  storyApp({
    ...options,
    route: { params: { tabId: elementId } },
  }) as Decorator;

const meta: Meta<DocumentTabComponent> = {
  title: 'Project/Document Tab',
  component: DocumentTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<DocumentTabComponent>;

/** A chapter in its folder: breadcrumbs above, the editor below. */
export const Chapter: Story = {
  decorators: [documentTab('doc-chapter-1', { project: 'novel-demo' })],
  play: async ({ canvas }) => {
    await canvas.findByText(/ferry/i, { selector: '.ProseMirror p' });
  },
};

/** A scene adds a strip with its status, point of view and synopsis. */
export const Scene: Story = {
  decorators: [documentTab('scene-2', { project: 'script-demo' })],
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('scene-strip')).toBeVisible();
    await canvas.findByTestId('conversation-bar');
  },
};
