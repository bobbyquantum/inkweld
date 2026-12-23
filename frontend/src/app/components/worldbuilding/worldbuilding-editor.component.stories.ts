import { inject } from '@angular/core';
import { ElementType } from '@inkweld/index';
import { ProjectStateService } from '@services/project/project-state.service';
import { ElementSyncProviderFactory } from '@services/sync/element-sync-provider.factory';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import {
  projectTab,
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../testing/stories/story-app';
import { WorldbuildingEditorComponent } from './worldbuilding-editor.component';

const meta: Meta<WorldbuildingEditorComponent> = {
  title: 'Project/Worldbuilding Editor',
  component: WorldbuildingEditorComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
  args: {
    elementId: 'char-elara',
    elementType: ElementType.Worldbuilding,
    username: STORY_USER.username,
    slug: STORY_PROJECT_SLUG,
  },
};

export default meta;
type Story = StoryObj<WorldbuildingEditorComponent>;

/** A character from the demo world, with its fields filled in. */
export const Character: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** A place, which has other tabs and fields, and backgrounds of its own. */
export const Location: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { elementId: 'loc-thornwood' },
};

/** A character that was just created: nothing filled in. */
export const Empty: Story = {
  decorators: [
    storyApp({
      project: 'worldbuilding-demo',
      setup: () => {
        const elements = inject(ProjectStateService).elements();
        const elara = elements.find(element => element.id === 'char-elara');
        if (!elara) throw new Error('The demo project has no char-elara');
        inject(ElementSyncProviderFactory)
          .getProvider()
          .updateElements([
            ...elements,
            { ...elara, id: 'char-new', name: 'Rhosyn Vale' },
          ]);
      },
    }),
  ],
  args: { elementId: 'char-new' },
};

/** A viewer reads the same character without being able to change it. */
export const ReadOnly: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', readOnly: true })],
};

/** On a phone the sections stack in an accordion. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};
