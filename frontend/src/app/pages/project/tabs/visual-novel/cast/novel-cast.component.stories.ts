import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { projectTab } from '../../../../../../testing/stories/story-app';
import {
  emptyDemoNovel,
  novelView,
} from '../../../../../../testing/stories/story-novel';
import { NovelCastComponent } from './novel-cast.component';

const meta: Meta<NovelCastComponent> = {
  title: 'Project/Visual Novel/Cast',
  component: NovelCastComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<NovelCastComponent>;

/** Who speaks, with their portraits, colours and sides. */
export const Demo: Story = {
  decorators: novelView(),
  play: async ({ canvas }) => {
    await expect(
      (await canvas.findAllByTestId('novel-cast-member'))[0]
    ).toBeVisible();
  },
};

/** The cast on a phone. */
export const Phone: Story = {
  ...Demo,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** A viewer sees the cast but cannot change it. */
export const ReadOnly: Story = {
  decorators: novelView({ readOnly: true }),
  play: async ({ canvas }) => {
    const [portrait] = await canvas.findAllByTestId('novel-choose-portrait');
    await expect(portrait).toBeDisabled();
  },
};

/** Nobody speaks in a story without chapters. */
export const Empty: Story = {
  decorators: novelView({ setup: emptyDemoNovel }),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/^Nobody has said anything yet/)
    ).toBeVisible();
  },
};
