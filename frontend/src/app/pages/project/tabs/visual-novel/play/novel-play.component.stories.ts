import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { projectTab } from '../../../../../../testing/stories/story-app';
import {
  emptyDemoNovel,
  novelView,
} from '../../../../../../testing/stories/story-novel';
import { NovelPlayComponent } from './novel-play.component';

const meta: Meta<NovelPlayComponent> = {
  title: 'Project/Visual Novel/Play',
  component: NovelPlayComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<NovelPlayComponent>;

/** The player beside the state it changes. */
export const Demo: Story = {
  decorators: novelView(),
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('novel-live-state')).toBeVisible();
  },
};

/** Playing on a phone. */
export const Phone: Story = {
  ...Demo,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** There is nothing to play before the first chapter. */
export const Empty: Story = {
  decorators: novelView({ setup: emptyDemoNovel }),
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('novel-play-empty')).toBeVisible();
  },
};
