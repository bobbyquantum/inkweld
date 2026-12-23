import { inject } from '@angular/core';
import { ElementType } from '@inkweld/index';
import { ProjectStateService } from '@services/project/project-state.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { projectTab, storyApp } from '../../../../../testing/stories/story-app';
import { TimelineTabComponent } from './timeline-tab.component';

const NEW_TIMELINE = 'timeline-new';

const route = { params: { tabId: 'timeline-moonveil' } };

const meta: Meta<TimelineTabComponent> = {
  title: 'Project/Timeline Tab',
  component: TimelineTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<TimelineTabComponent>;

/** The history of a world: eras, tracks and events in its own calendar. */
export const Chronicle: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', route })],
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('timeline-canvas')).toBeVisible();
  },
};

/** The same timeline on a phone. */
export const Phone: Story = {
  ...Chronicle,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** A viewer can look around but not add anything. */
export const ReadOnly: Story = {
  ...Chronicle,
  decorators: [
    storyApp({ project: 'worldbuilding-demo', readOnly: true, route }),
  ],
};

/** A new timeline first asks which calendar it uses. */
export const NewTimeline: Story = {
  decorators: [
    storyApp({
      project: 'worldbuilding-demo',
      route: { params: { tabId: NEW_TIMELINE } },
      setup: () => {
        const state = inject(ProjectStateService);
        const elements = state.elements();
        state.elements.set([
          ...elements,
          {
            id: NEW_TIMELINE,
            name: 'The War Years',
            type: ElementType.Timeline,
            parentId: null,
            level: 0,
            order: elements.length,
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
    await expect(await canvas.findByTestId('timeline-setup')).toBeVisible();
  },
};
