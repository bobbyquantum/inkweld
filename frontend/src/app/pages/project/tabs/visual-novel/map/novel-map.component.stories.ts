import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { projectTab } from '../../../../../../testing/stories/story-app';
import {
  emptyDemoNovel,
  novelView,
} from '../../../../../../testing/stories/story-novel';
import { NovelMapComponent } from './novel-map.component';

const meta: Meta<NovelMapComponent> = {
  title: 'Project/Visual Novel/Story Map',
  component: NovelMapComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<NovelMapComponent>;

/** Chapters as lanes, with their passages and the choices between them. */
export const Demo: Story = {
  decorators: novelView(),
  play: async ({ canvas }) => {
    await expect((await canvas.findAllByTestId('novel-lane')).length).toBe(3);
  },
};

/** The map on a phone. */
export const Phone: Story = {
  ...Demo,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** A viewer can look and play, but not add chapters. */
export const ReadOnly: Story = {
  decorators: novelView({ readOnly: true }),
  play: async ({ canvas }) => {
    await canvas.findAllByTestId('novel-lane');
    await expect(canvas.queryByTestId('novel-add-chapter')).toBeNull();
  },
};

/** A new novel offers to write or pick the first chapter. */
export const Empty: Story = {
  decorators: novelView({ setup: emptyDemoNovel }),
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('novel-map-empty')).toBeVisible();
  },
};
