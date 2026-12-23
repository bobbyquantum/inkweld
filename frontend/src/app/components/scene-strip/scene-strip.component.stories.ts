import { inject } from '@angular/core';
import { sceneMetadataPatch } from '@models/scene-metadata';
import { DocumentService } from '@services/project/document.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../testing/stories/story-app';
import { SceneStripComponent } from './scene-strip.component';

const documentId = (elementId: string) =>
  `${STORY_USER.username}:${STORY_PROJECT_SLUG}:${elementId}`;

/** A word target, and the count the open editor would report. */
const withTarget = () => {
  inject(DocumentService).updateWordCount(documentId('scene-1'), 960);
  inject(ProjectStateService).updateElementMetadata(
    'scene-1',
    sceneMetadataPatch({ wordTarget: 1500 })
  );
};

const meta: Meta<SceneStripComponent> = {
  title: 'Project/Scene Strip',
  component: SceneStripComponent,
  parameters: { layout: 'fullscreen' },
  args: { elementId: 'scene-1', documentId: documentId('scene-1') },
};

export default meta;
type Story = StoryObj<SceneStripComponent>;

/** Status, point of view, place and words against target above a scene. */
export const Default: Story = {
  decorators: [storyApp({ project: 'script-demo', setup: withTarget })],
};

/** A document that has just become a scene: every chip asks to be set. */
export const NothingSet: Story = {
  decorators: [
    storyApp({
      project: 'novel-demo',
      setup: () => {
        inject(ProjectStateService).updateElementMetadata('doc-chapter-1', {
          role: 'scene',
        });
      },
    }),
  ],
  args: {
    elementId: 'doc-chapter-1',
    documentId: documentId('doc-chapter-1'),
  },
};

/** The status changes in place from a menu. */
export const StatusMenu: Story = {
  decorators: [storyApp({ project: 'script-demo', setup: withTarget })],
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('scene-strip-status'));
    await waitFor(() =>
      expect(screen.getByTestId('scene-strip-status-final')).toBeVisible()
    );
  },
};

/** A viewer can follow the links but not change anything. */
export const ReadOnly: Story = {
  decorators: [
    storyApp({ project: 'script-demo', readOnly: true, setup: withTarget }),
  ],
};

/** The strip at phone width. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'script-demo', setup: withTarget })],
};
