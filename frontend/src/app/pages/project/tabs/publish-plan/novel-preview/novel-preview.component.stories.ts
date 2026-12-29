import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { projectTab } from '../../../../../../testing/stories/story-app';
import {
  DEMO_NOVEL,
  novelTab,
} from '../../../../../../testing/stories/story-novel';
import { NovelPreviewComponent } from './novel-preview.component';

const meta: Meta<NovelPreviewComponent> = {
  title: 'Project/Publish Plan Tab/Novel Preview',
  component: NovelPreviewComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [novelTab(), projectTab()],
};

export default meta;
type Story = StoryObj<NovelPreviewComponent>;

/** The story as it will be in the file, with its state beside it. */
export const Demo: Story = {
  args: { novelId: DEMO_NOVEL },
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('novel-live-state')).toBeVisible();
  },
};

/** The plan's visual novel was deleted. */
export const Missing: Story = {
  args: { novelId: '' },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(/at least one chapter/)).toBeVisible();
  },
};
