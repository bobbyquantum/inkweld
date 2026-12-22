import { inject } from '@angular/core';
import { sceneMetadataPatch } from '@models/scene-metadata';
import { ProjectStateService } from '@services/project/project-state.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { projectTab, storyApp } from '../../../testing/stories/story-app';
import {
  FolderElementEditorComponent,
  type FolderViewMode,
} from './folder-element-editor.component';

/** The demo novel's chapters, planned as scenes. */
const planScenes = () => {
  const state = inject(ProjectStateService);
  const scenes: Record<string, Parameters<typeof sceneMetadataPatch>[0]> = {
    'doc-chapter-1': {
      synopsis: 'A passenger pays for the last crossing with a brass token.',
      status: 'final',
      wordTarget: 250,
    },
    'doc-chapter-2': {
      synopsis: 'The river drops and shows what it has been hiding.',
      status: 'draft',
      wordTarget: 400,
    },
    'doc-chapter-3': {},
  };
  for (const [id, fields] of Object.entries(scenes)) {
    state.setDocumentRole(id, 'scene');
    state.updateElementMetadata(id, sceneMetadataPatch(fields));
  }
};

/** Remember a view on the folder, as picking it in the toolbar does. */
const showAs = (folderId: string, viewMode: FolderViewMode) => () =>
  inject(ProjectStateService).updateElementMetadata(folderId, { viewMode });

const meta: Meta<FolderElementEditorComponent> = {
  title: 'Project/Folder',
  component: FolderElementEditorComponent,
  parameters: { layout: 'fullscreen' },
  args: { elementId: 'folder-manuscript' },
};

export default meta;
type Story = StoryObj<FolderElementEditorComponent>;

/** A folder that holds scenes opens as index cards. */
export const Corkboard: Story = {
  decorators: [
    projectTab(),
    storyApp({ project: 'novel-demo', setup: planScenes }),
  ],
};

/** The same scenes as a table. */
export const Outline: Story = {
  decorators: [
    projectTab(),
    storyApp({
      project: 'novel-demo',
      setup: () => {
        planScenes();
        showAs('folder-manuscript', 'outline')();
      },
    }),
  ],
};

/** A folder without scenes in it opens as a grid. */
export const Grid: Story = {
  args: { elementId: 'folder-geo' },
  decorators: [projectTab(), storyApp({ project: 'worldbuilding-demo' })],
};

/** The plain list. */
export const List: Story = {
  args: { elementId: 'folder-geo' },
  decorators: [
    projectTab(),
    storyApp({
      project: 'worldbuilding-demo',
      setup: showAs('folder-geo', 'list'),
    }),
  ],
};

/** Someone who can only read gets no button to add anything. */
export const ReadOnly: Story = {
  args: { elementId: 'folder-geo' },
  decorators: [
    projectTab(),
    storyApp({ project: 'worldbuilding-demo', readOnly: true }),
  ],
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Eldoria')).toBeVisible();
    await expect(canvas.queryByTestId('folder-add-element')).toBeNull();
  },
};

/** A folder with nothing in it yet. */
export const Empty: Story = {
  args: { elementId: 'folder-geo' },
  decorators: [
    projectTab(),
    storyApp({
      project: 'worldbuilding-demo',
      setup: () => {
        const state = inject(ProjectStateService);
        state.elements.update(elements =>
          elements.filter(e => e.parentId !== 'folder-geo')
        );
      },
    }),
  ],
};

/** The list on a phone. */
export const ListOnPhone: Story = {
  ...List,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
