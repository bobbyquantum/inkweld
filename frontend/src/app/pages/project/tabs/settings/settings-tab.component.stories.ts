import { DestroyRef, inject } from '@angular/core';
import {
  type Collaborator,
  CollaboratorCollaboratorType,
  CollaboratorRole,
  InvitationStatus,
  type Project,
  ProjectAccessRole,
} from '@inkweld/index';
import { SettingsService } from '@services/core/settings.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent } from 'storybook/test';

import {
  apiError,
  type StoryRoutes,
} from '../../../../../testing/stories/story-api';
import {
  projectTab,
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../../../testing/stories/story-app';
import { SettingsTabComponent } from './settings-tab.component';

const PROJECT_PATH = `${STORY_USER.username}/${STORY_PROJECT_SLUG}`;
const COLLABORATORS = `GET /api/v1/collaboration/${PROJECT_PATH}/collaborators`;

const PROJECT: Project = {
  id: 'project-ferry',
  slug: STORY_PROJECT_SLUG,
  title: 'The Night Ferry',
  username: STORY_USER.username,
  createdDate: '2026-01-12T09:00:00.000Z',
  updatedDate: '2026-06-01T09:00:00.000Z',
  access: {
    isOwner: true,
    canRead: true,
    canWrite: true,
    canAdmin: true,
    role: null,
  },
};

const collaborator = (
  username: string,
  details: Partial<Collaborator>
): Collaborator => ({
  projectId: PROJECT.id,
  userId: `user-${username}`,
  username,
  name: null,
  role: CollaboratorRole.Viewer,
  status: InvitationStatus.Accepted,
  invitedBy: STORY_USER.id,
  invitedByUsername: STORY_USER.username,
  invitedAt: Date.UTC(2026, 2, 3),
  acceptedAt: Date.UTC(2026, 2, 4),
  collaboratorType: CollaboratorCollaboratorType.User,
  clientName: null,
  ...details,
});

const PEOPLE: Collaborator[] = [
  collaborator('tomas', {
    name: 'Tomas Reyne',
    role: CollaboratorRole.Editor,
  }),
  collaborator('imogen', {
    name: 'Imogen Hale',
    status: InvitationStatus.Pending,
    acceptedAt: null,
  }),
  collaborator('outline-helper', {
    collaboratorType: CollaboratorCollaboratorType.OauthApp,
    clientName: 'Outline Helper',
    role: CollaboratorRole.Editor,
  }),
];

/** Shows one section of a project that lives on a server. */
const serverSettings = (
  section: string,
  options: { project?: Partial<Project>; ai?: boolean; api?: StoryRoutes } = {}
) =>
  storyApp({
    mode: 'server',
    route: { queryParams: { section } },
    api: {
      [COLLABORATORS]: PEOPLE,
      [`GET /api/v1/projects/${PROJECT_PATH}/storage-size`]: {
        dataBytes: 412_000,
        mediaBytes: 7_340_000,
        totalBytes: 7_752_000,
      },
      [`GET /api/v1/media/${PROJECT_PATH}`]: { items: [], total: 0 },
      ...options.api,
    },
    setup: () => {
      inject(ProjectStateService).project.set({
        ...PROJECT,
        ...options.project,
      });
      // The choice is kept in the browser, so put it back for other stories.
      const settings = inject(SettingsService);
      settings.setAiAllowed(options.ai ?? false);
      inject(DestroyRef).onDestroy(() => settings.setAiAllowed(false));
    },
  });

const meta: Meta<SettingsTabComponent> = {
  title: 'Project/Settings Tab',
  component: SettingsTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<SettingsTabComponent>;

/** Settings open on exporting and importing the project. */
export const Actions: Story = {
  decorators: [storyApp({ project: 'novel-demo' })],
};

/** On a phone the sections fold into an accordion. */
export const Phone: Story = {
  ...Actions,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** A viewer only gets export and sync. */
export const Viewer: Story = {
  decorators: [
    serverSettings('actions', {
      project: {
        username: 'tomas',
        access: {
          isOwner: false,
          canRead: true,
          canWrite: false,
          canAdmin: false,
          role: ProjectAccessRole.Viewer,
        },
      },
      api: {
        [`GET /api/v1/collaboration/tomas/${STORY_PROJECT_SLUG}/collaborators`]:
          [],
        [`GET /api/v1/projects/tomas/${STORY_PROJECT_SLUG}/storage-size`]:
          apiError(403),
        [`GET /api/v1/media/tomas/${STORY_PROJECT_SLUG}`]: {
          items: [],
          total: 0,
        },
      },
    }),
  ],
};

/** What the project takes up on the server, and its media sync. */
export const Sync: Story = {
  decorators: [serverSettings('sync')],
};

/** A project kept in this browser has nothing to sync with. */
export const SyncLocal: Story = {
  decorators: [
    storyApp({
      project: 'novel-demo',
      route: { queryParams: { section: 'sync' } },
    }),
  ],
};

/** The public link, the people invited and a connected app. */
export const Collaboration: Story = {
  decorators: [
    serverSettings('collaboration', {
      project: { isPublic: true, publicComments: true },
    }),
  ],
};

/** Inviting someone by username. */
export const Invite: Story = {
  decorators: [
    serverSettings('collaboration', { api: { [COLLABORATORS]: [] } }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('show-invite-form-button'));
    const username = await canvas.findByTestId('invite-username-input');
    await userEvent.type(username, 'imogen');
    await expect(username).toHaveValue('imogen');
  },
};

/** The list of collaborators couldn't be loaded. */
export const CollaboratorsFailed: Story = {
  decorators: [
    serverSettings('collaboration', {
      api: { [COLLABORATORS]: apiError(500) },
    }),
  ],
};

/** The address for connecting outside tools, for people who allow AI. */
export const Mcp: Story = {
  name: 'MCP',
  decorators: [serverSettings('mcp', { ai: true })],
};

/** Renaming and deleting the project. */
export const DangerZone: Story = {
  decorators: [serverSettings('danger')],
};

/** An address with capitals and spaces can't be used. */
export const RenameInvalid: Story = {
  decorators: [serverSettings('danger')],
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByTestId('rename-project-button'));
    const slug = await canvas.findByTestId('new-slug-input');
    await userEvent.type(slug, 'The Last Ferry');
    await userEvent.tab();
    await expect(canvas.getByTestId('confirm-rename-button')).toBeDisabled();
  },
};
