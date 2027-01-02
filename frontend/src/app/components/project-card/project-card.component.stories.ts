import { inject } from '@angular/core';
import type { Project } from '@inkweld/index';
import { SyncQueueService, SyncStage } from '@services/sync/sync-queue.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, screen, spyOn, userEvent, waitFor } from 'storybook/test';

import {
  API_PENDING,
  apiError,
  type StoryRoutes,
} from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { ProjectCardComponent } from './project-card.component';

const project: Project = {
  id: 'project-night-ferry',
  slug: 'the-night-ferry',
  title: 'The Night Ferry',
  description: 'A ferry pilot follows her missing brother across the river.',
  username: 'ada',
  coverImage: null,
  createdDate: '2025-10-01T09:00:00Z',
  updatedDate: '2026-03-02T09:00:00Z',
};

let cover: Blob;

/** A server profile whose projects have a cover to download. */
const onServer = (api: StoryRoutes = {}, setup?: () => void) =>
  storyApp({
    mode: 'server',
    api: { 'GET /api/v1/projects/*/*/cover': () => cover, ...api },
    setup: async () => {
      setup?.();
      const image = await fetch(
        'assets/project-templates/ttrpg-demo/media/cover-the-drowned-lantern.jpg'
      );
      cover = await image.blob();
    },
  });

/** Sync the project as the home page does; `answer` decides how far it gets. */
const syncing = (answer: unknown) =>
  onServer(
    { [`GET /api/v1/projects/${project.username}/${project.slug}`]: answer },
    () => {
      void inject(SyncQueueService).syncAllProjects([project]);
    }
  );

const meta: Meta<ProjectCardComponent> = {
  title: 'Components/Project Card',
  component: ProjectCardComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="width: 220px">${story}</div>`
    ),
  ],
  args: {
    project,
    projectId: project.id,
    isShared: false,
    isActivated: true,
    activationRequired: true,
    isPinned: false,
  },
};

export default meta;
type Story = StoryObj<ProjectCardComponent>;

/** A project without a cover gets its title on a plain one. */
export const Default: Story = { decorators: [onServer()] };

/** Someone else's project, with its own cover, pinned to the top. */
export const PinnedAndShared: Story = {
  args: {
    project: {
      ...project,
      slug: 'the-drowned-lantern',
      title: 'The Drowned Lantern',
      username: 'tomas',
      coverImage: 'cover.jpg',
    },
    isPinned: true,
    isShared: true,
    sharedByUsername: 'tomas',
  },
  decorators: [onServer()],
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByTestId('project-cover-image')
    ).toBeVisible();
  },
};

/** What can be done with a project, from the corner of its card. */
export const Menu: Story = {
  decorators: [onServer()],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByTestId('project-card-kebab'));
    const item = await screen.findByTestId('project-card-delete');
    await waitFor(() => expect(item).toBeVisible());
  },
};

/** On the server only: greyed out until it is downloaded. */
export const NotOnThisDevice: Story = {
  args: { isActivated: false },
  decorators: [onServer()],
};

/** Being synced. */
export const Syncing: Story = { decorators: [syncing(API_PENDING)] };

/** The sync failed. */
export const SyncFailed: Story = {
  decorators: [syncing(apiError(503))],
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('sync-overlay')).toHaveClass(
      'failed'
    );
  },
};

/** Some of it is missing on this device still. */
export const SyncIncomplete: Story = {
  decorators: [
    onServer({}, () => {
      // Documents come over a WebSocket, which a story can't answer
      spyOn(inject(SyncQueueService), 'getProjectStatus').mockReturnValue({
        stage: SyncStage.Failed,
        unsynced: { documents: 12, files: 3 },
      });
    }),
  ],
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('sync-overlay')).toHaveTextContent(
      '12 documents not synced 3 files not synced'
    );
  },
};

/** Cancelled by the user. */
export const SyncCancelled: Story = {
  decorators: [
    onServer({}, () => {
      const queue = inject(SyncQueueService);
      void queue.syncAllProjects([project]);
      queue.cancelSync();
    }),
  ],
  play: async ({ canvas }) => {
    await expect(await canvas.findByTestId('sync-overlay')).toHaveClass(
      'failed'
    );
  },
};
