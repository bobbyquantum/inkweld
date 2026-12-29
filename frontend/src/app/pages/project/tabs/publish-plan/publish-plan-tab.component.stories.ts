import { inject } from '@angular/core';
import { ProjectStateService } from '@services/project/project-state.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent } from 'storybook/test';

import {
  projectTab,
  storyApp,
  type StoryAppOptions,
} from '../../../../../testing/stories/story-app';
import { PublishPlanTabComponent } from './publish-plan-tab.component';

const PLAN_ID = 'plan-shooting-script';

const publishPlan = (options: StoryAppOptions = {}) =>
  storyApp({
    project: 'script-demo',
    route: { params: { tabId: PLAN_ID } },
    ...options,
  });

const meta: Meta<PublishPlanTabComponent> = {
  title: 'Project/Publish Plan Tab',
  component: PublishPlanTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<PublishPlanTabComponent>;

/** Opens one section of the plan from the side navigation. */
const openSection =
  (key: string): Story['play'] =>
  async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId(`nav-${key}`));
  };

/** The plan opens on its name, format and book details. */
export const Details: Story = {
  decorators: [publishPlan()],
};

/** What goes in the book, in order, with word counts. */
export const Contents: Story = {
  decorators: [publishPlan()],
  play: openSection('contents'),
};

/** Chapter headings, quotes and page styles. */
export const Formatting: Story = {
  decorators: [publishPlan()],
  play: openSection('formatting'),
};

/** Generating the file, and the files made before. */
export const Publish: Story = {
  decorators: [publishPlan()],
  play: openSection('publish'),
};

/** A plan with nothing in it offers to add the whole project. */
export const EmptyContents: Story = {
  decorators: [
    publishPlan({
      setup: () => {
        const state = inject(ProjectStateService);
        const plan = state.getPublishPlan(PLAN_ID);
        if (plan) state.updatePublishPlan({ ...plan, items: [] });
      },
    }),
  ],
  play: async context => {
    await openSection('contents')?.(context);
    await expect(
      await context.canvas.findByTestId('empty-content-state')
    ).toBeVisible();
  },
};

const novelPlan = storyApp({
  project: 'visual-novel-demo',
  route: { params: { tabId: 'plan-visual-novel' } },
});

/** A plan for a visual novel only asks which one. */
export const VisualNovel: Story = {
  decorators: [novelPlan],
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('open-novel')).toBeVisible();
    await expect(canvas.queryByTestId('nav-contents')).toBeNull();
  },
};

/** The preview of a visual novel can be played. */
export const VisualNovelPreview: Story = {
  decorators: [novelPlan],
  play: async context => {
    await openSection('preview')?.(context);
    await expect(
      await context.canvas.findByTestId('novel-live-state')
    ).toBeVisible();
  },
};

/** On a phone the sections fold into an accordion. */
export const Phone: Story = {
  decorators: [publishPlan()],
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
