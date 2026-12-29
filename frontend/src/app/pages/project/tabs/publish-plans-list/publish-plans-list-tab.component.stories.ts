import { inject } from '@angular/core';
import { PublishFormat } from '@models/publish-plan';
import { ProjectStateService } from '@services/project/project-state.service';
import { PublishedFilesService } from '@services/publish/published-files.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent } from 'storybook/test';

import {
  projectTab,
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../../../testing/stories/story-app';
import { PublishPlansListTabComponent } from './publish-plans-list-tab.component';

/** Publishes the first plan twice, so its card has a history. */
async function publishFirstPlan(): Promise<void> {
  const files = inject(PublishedFilesService);
  const [plan] = inject(ProjectStateService).publishPlans();
  for (const draft of ['second-draft', 'third-draft']) {
    await files.savePublishedFile(
      `${STORY_USER.username}/${STORY_PROJECT_SLUG}`,
      new Blob(['%PDF'.padEnd(184_320)], { type: 'application/pdf' }),
      {
        filename: `the-night-ferry-${draft}.pdf`,
        format: PublishFormat.PDF_SIMPLE,
        mimeType: 'application/pdf',
        planName: plan.name,
        planId: plan.id,
        metadata: {
          title: 'The Night Ferry',
          author: 'Imogen Hale',
          itemCount: 4,
        },
      }
    );
  }
}

const meta: Meta<PublishPlansListTabComponent> = {
  title: 'Project/Publish Plans Tab',
  component: PublishPlansListTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<PublishPlansListTabComponent>;

/** A novel's plans, none of them published yet. */
export const Plans: Story = {
  decorators: [storyApp({ project: 'novel-demo' })],
};

/** A plan opened up to show the files it has made. */
export const History: Story = {
  decorators: [storyApp({ project: 'novel-demo', setup: publishFirstPlan })],
  play: async ({ canvas }) => {
    await canvas.findByTestId('plan-last-published');
    const [toggle] = canvas.getAllByTestId('toggle-history-button');
    await userEvent.click(toggle);
    await expect(canvas.getAllByTestId('history-item')).toHaveLength(2);
  },
};

/** The same card on a phone. */
export const Phone: Story = {
  ...History,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** A project without plans offers to make the first one. */
export const Empty: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** A visual novel without a plan gets one with a click. */
export const VisualNovelWithoutPlan: Story = {
  decorators: [
    storyApp({
      project: 'visual-novel-demo',
      setup: () =>
        inject(ProjectStateService).deletePublishPlan('plan-visual-novel'),
    }),
  ],
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByTestId('create-novel-plan-button')
    ).toBeVisible();
  },
};

/** A viewer can read the plans but not add or delete any. */
export const ReadOnly: Story = {
  decorators: [storyApp({ project: 'novel-demo', readOnly: true })],
};
