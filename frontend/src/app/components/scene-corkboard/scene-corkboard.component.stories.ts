import { inject } from '@angular/core';
import { ElementType } from '@inkweld/index';
import { sceneMetadataPatch } from '@models/scene-metadata';
import { ProjectStateService } from '@services/project/project-state.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { SceneCorkboardComponent } from './scene-corkboard.component';

/** Give the script's scenes word targets, and add a note and a sub-folder. */
function addVariety(): void {
  const state = inject(ProjectStateService);
  state.updateElementMetadata(
    'scene-1',
    sceneMetadataPatch({ wordTarget: 150 })
  );
  state.updateElementMetadata(
    'scene-2',
    sceneMetadataPatch({ status: 'final', wordTarget: 1200 })
  );
  state.updateElementMetadata(
    'scene-3',
    sceneMetadataPatch({ status: null, synopsis: '' })
  );
  state.addElement(
    ElementType.Item,
    'Lamp room lighting notes',
    'folder-script'
  );
  state.addElement(ElementType.Folder, 'Cut scenes', 'folder-script');
}

const meta: Meta<SceneCorkboardComponent> = {
  title: 'Project/Scene Corkboard',
  component: SceneCorkboardComponent,
  args: { folderId: 'folder-script' },
};

export default meta;
type Story = StoryObj<SceneCorkboardComponent>;

/** The scenes of a short script as index cards, in order. */
export const Scenes: Story = {
  decorators: [storyApp({ project: 'script-demo' })],
};

/** Word targets, every kind of card, and a scene without a synopsis yet. */
export const MixedCards: Story = {
  decorators: [storyApp({ project: 'script-demo', setup: addVariety })],
};

/** A viewer reads the cards but can't edit or drag them. */
export const ReadOnly: Story = {
  decorators: [storyApp({ project: 'script-demo', readOnly: true })],
};

/** One card per row on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'script-demo', setup: addVariety })],
};
