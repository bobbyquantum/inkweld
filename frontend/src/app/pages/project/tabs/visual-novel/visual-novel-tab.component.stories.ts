import { inject } from '@angular/core';
import { novelConfigMetadata } from '@inkweld/visual-novel';
import { ProjectStateService } from '@services/project/project-state.service';
import { VisualNovelService } from '@services/visual-novel/visual-novel.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent } from 'storybook/test';

import { projectTab } from '../../../../../testing/stories/story-app';
import {
  DEMO_NOVEL,
  emptyDemoNovel,
  novelTab,
} from '../../../../../testing/stories/story-novel';
import { VisualNovelTabComponent } from './visual-novel-tab.component';

const meta: Meta<VisualNovelTabComponent> = {
  title: 'Project/Visual Novel/Tab',
  component: VisualNovelTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<VisualNovelTabComponent>;

/** The designer opens on the story map. */
export const Demo: Story = {
  decorators: [novelTab()],
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('novel-map')).toBeVisible();
    await expect(canvas.getByTestId('novel-export')).toBeEnabled();
  },
};

/** The designer on a phone. */
export const Phone: Story = {
  ...Demo,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** The list of what is wrong, here with variables that no longer exist. */
export const Problems: Story = {
  decorators: [
    novelTab({
      setup: () => {
        const novel = inject(VisualNovelService).novel(DEMO_NOVEL);
        if (!novel) throw new Error('The demo has no visual novel');
        inject(ProjectStateService).updateElementMetadata(
          DEMO_NOVEL,
          novelConfigMetadata({ ...novel.config, variables: [] })
        );
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('novel-issues-toggle'));
    await expect(canvas.getByTestId('novel-issues')).toBeVisible();
  },
};

/** A new novel has nothing to export. */
export const Empty: Story = {
  decorators: [novelTab({ setup: emptyDemoNovel })],
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('novel-map-empty')).toBeVisible();
    await expect(canvas.getByTestId('novel-export')).toBeDisabled();
  },
};
