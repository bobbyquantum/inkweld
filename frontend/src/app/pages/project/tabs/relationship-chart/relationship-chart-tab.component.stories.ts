import { inject } from '@angular/core';
import { ElementType } from '@inkweld/index';
import { ProjectStateService } from '@services/project/project-state.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { projectTab, storyApp } from '../../../../../testing/stories/story-app';
import { RelationshipChartTabComponent } from './relationship-chart-tab.component';

const NEW_CHART = 'chart-new';

const route = { params: { tabId: 'chart-character-web' } };

const meta: Meta<RelationshipChartTabComponent> = {
  title: 'Project/Relationship Chart Tab',
  component: RelationshipChartTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<RelationshipChartTabComponent>;

/** Who knows, loves and fights whom. */
export const CharacterWeb: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', route })],
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('chart-area')).toBeVisible();
  },
};

/** The same chart on a phone. */
export const Phone: Story = {
  ...CharacterWeb,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** A chart in a project with nothing else in it to show yet. */
export const Empty: Story = {
  decorators: [
    storyApp({
      project: 'empty',
      route: { params: { tabId: NEW_CHART } },
      setup: () => {
        const state = inject(ProjectStateService);
        state.elements.set([
          {
            id: NEW_CHART,
            name: 'Family tree',
            type: ElementType.RelationshipChart,
            parentId: null,
            level: 0,
            order: 0,
            expandable: false,
            version: 0,
            metadata: {},
          },
        ]);
        state.updateElements(state.elements());
      },
    }),
  ],
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('chart-empty-state')).toBeVisible();
  },
};
