import { inject } from '@angular/core';
import { ElementType } from '@inkweld/index';
import { sceneMetadataPatch } from '@models/scene-metadata';
import { ProjectStateService } from '@services/project/project-state.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { SceneOutlineComponent } from './scene-outline.component';

/** Add a prologue in a folder, word targets and a scene still to be written. */
function addPrologue(): void {
  const state = inject(ProjectStateService);
  state.updateElementMetadata(
    'scene-1',
    sceneMetadataPatch({ wordTarget: 150 })
  );
  state.updateElementMetadata(
    'scene-2',
    sceneMetadataPatch({ status: 'final', wordTarget: 1200 })
  );
  const act = state.addElement(ElementType.Folder, 'Prologue', 'folder-script');
  const scene = state.addElement(
    ElementType.Item,
    'Iona brings the boat home through the narrows with one engine',
    act
  );
  if (scene) {
    state.updateElementMetadata(scene, { role: 'scene' });
  }
  state.addElement(ElementType.Item, 'Weather log, for reference', act);
}

const meta: Meta<SceneOutlineComponent> = {
  title: 'Project/Scene Outline',
  component: SceneOutlineComponent,
  args: { folderId: 'folder-script' },
};

export default meta;
type Story = StoryObj<SceneOutlineComponent>;

/** The scenes of a short script in a table, with totals underneath. */
export const Scenes: Story = {
  decorators: [storyApp({ project: 'script-demo' })],
};

/** Nested folders, notes, word targets and a scene still to be written. */
export const Nested: Story = {
  decorators: [storyApp({ project: 'script-demo', setup: addPrologue })],
};

/** A folder with nothing written in it. */
export const Empty: Story = {
  decorators: [storyApp({ project: 'script-demo' })],
  args: { folderId: 'folder-props' },
};

/** A viewer reads the outline but can't edit it. */
export const ReadOnly: Story = {
  decorators: [storyApp({ project: 'script-demo', readOnly: true })],
};

/** On a phone the table scrolls sideways. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'script-demo', setup: addPrologue })],
};
