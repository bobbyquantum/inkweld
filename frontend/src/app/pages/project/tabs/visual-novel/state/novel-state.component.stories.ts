import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { projectTab } from '../../../../../../testing/stories/story-app';
import {
  emptyDemoNovel,
  novelView,
} from '../../../../../../testing/stories/story-novel';
import { NovelStateComponent } from './novel-state.component';

const meta: Meta<NovelStateComponent> = {
  title: 'Project/Visual Novel/State',
  component: NovelStateComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<NovelStateComponent>;

/** What the story remembers, and how often each variable is used. */
export const Demo: Story = {
  decorators: novelView(),
  play: async ({ canvas }) => {
    await expect(
      (await canvas.findAllByTestId('novel-variable'))[0]
    ).toBeVisible();
  },
};

/** The variables on a phone. */
export const Phone: Story = {
  ...Demo,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** A viewer sees the variables without the form for new ones. */
export const ReadOnly: Story = {
  decorators: novelView({ readOnly: true }),
  play: async ({ canvas }) => {
    await canvas.findAllByTestId('novel-variable');
    await expect(canvas.queryByTestId('novel-new-variable')).toBeNull();
  },
};

/** Nothing to remember yet. */
export const Empty: Story = {
  decorators: novelView({ setup: emptyDemoNovel }),
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('novel-new-variable')).toBeVisible();
  },
};
