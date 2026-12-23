import { inject } from '@angular/core';
import { ProjectStateService } from '@services/project/project-state.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { projectTab, storyApp } from '../../../../../testing/stories/story-app';
import { TrashTabComponent } from './trash-tab.component';

/** Throws away a document, a character and a folder with things in it. */
async function fillTrash(): Promise<void> {
  const state = inject(ProjectStateService);
  for (const id of ['doc-outline', 'char-elias', 'folder-locations']) {
    await state.moveToTrash(id);
  }
}

const meta: Meta<TrashTabComponent> = {
  title: 'Project/Trash Tab',
  component: TrashTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<TrashTabComponent>;

/** A document, a character and a folder with everything inside it. */
export const WithItems: Story = {
  decorators: [storyApp({ project: 'novel-demo', setup: fillTrash })],
};

/** The same Trash on a phone. */
export const Phone: Story = {
  ...WithItems,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** Nothing has been deleted. */
export const Empty: Story = {
  decorators: [storyApp({ project: 'novel-empty' })],
};

/** A viewer sees what was deleted but can't restore or remove it. */
export const ReadOnly: Story = {
  decorators: [
    storyApp({ project: 'novel-demo', readOnly: true, setup: fillTrash }),
  ],
};
