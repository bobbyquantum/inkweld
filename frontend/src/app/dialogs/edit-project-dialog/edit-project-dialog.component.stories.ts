import { DestroyRef, inject } from '@angular/core';
import { type Project } from '@inkweld/index';
import {
  AI_PREFERENCE_KEY,
  AI_PREFERENCE_UNSYNCED_KEY,
  SettingsService,
} from '@services/core/settings.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { apiError } from '../../../testing/stories/story-api';
import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { EditProjectDialogComponent } from './edit-project-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Edit Project',
};

export default meta;
type Story = StoryObj;

/** Choose Allow AI. The choice is the whole browser's, so take it back after. */
function allowAi(): void {
  inject(SettingsService).setAiAllowed(true);
  inject(DestroyRef).onDestroy(() => {
    localStorage.removeItem(AI_PREFERENCE_KEY);
    localStorage.removeItem(AI_PREFERENCE_UNSYNCED_KEY);
  });
}

/** A picture from the author's disk: a portrait of the demo world. */
async function portrait(): Promise<File> {
  const response = await fetch(
    'assets/project-templates/worldbuilding-demo/media/elara.jpg'
  );
  return new File([await response.blob()], 'elara-portrait.jpg', {
    type: 'image/jpeg',
  });
}

const PROJECT: Project = {
  id: 'project-lantern',
  slug: STORY_PROJECT_SLUG,
  username: STORY_USER.username,
  title: 'The Lantern Ferry',
  description:
    'Ada Quill takes over her grandfather’s ferry and finds that one passenger never gets off.',
  createdDate: '2026-03-02T09:00:00.000Z',
  updatedDate: '2026-12-18T21:30:00.000Z',
};

/** The dialog in a profile set up by `app`. */
function editProject(app: StoryAppOptions): Story {
  const story = dialogStory(EditProjectDialogComponent, {
    data: PROJECT,
    disableClose: true,
    width: '600px',
    maxWidth: '100vw',
  });
  return {
    ...story,
    decorators: [story.decorators ?? [], storyApp(app)].flat(),
  };
}

const withCover = editProject({
  project: 'worldbuilding-demo',
  setup: () => {
    const state = inject(ProjectStateService);
    const project = state.project();
    if (project) state.updateProject(project, 'img-elara');
  },
});

/** A project without a cover yet. */
export const NoCover: Story = editProject({ project: 'worldbuilding-demo' });

/** The cover is shown next to the title and description. */
export const WithCover: Story = {
  ...withCover,
  play: async () => {
    await expect(
      await screen.findByTestId('cover-preview')
    ).toBeInTheDocument();
  },
};

/** A cover that is drawn on one of the project's canvases. */
export const LiveCover: Story = {
  ...editProject({
    project: 'worldbuilding-demo',
    setup: () => {
      const state = inject(ProjectStateService);
      const project = state.project();
      if (project) state.updateProject(project, 'img-elara');
      state.createCoverCanvas();
    },
  }),
  play: async () => {
    await expect(
      await screen.findByTestId('live-cover-open')
    ).toBeInTheDocument();
  },
};

/** A project needs a title. */
export const TitleMissing: Story = {
  ...NoCover,
  play: async () => {
    await userEvent.clear(
      await screen.findByTestId('edit-project-title-input')
    );
    await userEvent.tab();
    await expect(
      await screen.findByText('Title is required')
    ).toBeInTheDocument();
  },
};

/** Cropping a chosen picture to the shape of a book cover. */
export const CropCover: Story = {
  ...NoCover,
  play: async () => {
    await userEvent.upload(
      await screen.findByLabelText('Cover image file'),
      await portrait()
    );
    await expect(
      await screen.findByTestId('cover-cropper')
    ).toBeInTheDocument();
  },
};

/** On a server that generates images, the cover can be generated too. */
export const WithImageGeneration: Story = editProject({
  mode: 'server',
  api: { 'GET /api/v1/projects/*/*/cover': apiError(404) },
  setup: allowAi,
});

/** On a phone, where the cover moves above the form. */
export const Phone: Story = {
  ...WithCover,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
