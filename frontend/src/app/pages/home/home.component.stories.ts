import { inject, signal } from '@angular/core';
import {
  type CollaboratedProject,
  CollaboratorRole,
  type ListPublicAnnouncements200ResponseInner,
  ListPublicAnnouncements200ResponseInnerPriority,
  ListPublicAnnouncements200ResponseInnerType,
  type PendingInvitation,
  type Project,
  type StorageUsage,
} from '@inkweld/index';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { NetworkStatusService } from '@services/core/network-status.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import { UnifiedProjectService } from '@services/local/unified-project.service';
import {
  applicationConfig,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, screen, userEvent, within } from 'storybook/test';

import {
  API_PENDING,
  apiError,
  type StoryRoutes,
} from '../../../testing/stories/story-api';
import {
  STORY_USER,
  storyApp,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { HomeComponent, PINNED_PROJECTS_STORAGE_KEY } from './home.component';

const PHONE = { viewport: { value: 'mobile2', isRotated: false } };

/** A cover needing no network: two colours, and a shape to tell them apart. */
const cover = (top: string, bottom: string, shape: string) =>
  new Blob(
    [
      `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="640">
        <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="${top}"/>
          <stop offset="1" stop-color="${bottom}"/>
        </linearGradient></defs>
        <rect width="400" height="640" fill="url(#g)"/>
        <g fill="none" stroke="#f0e3d0" stroke-width="4">${shape}</g>
      </svg>`,
    ],
    { type: 'image/svg+xml' }
  );

const project = (
  slug: string,
  title: string,
  updatedDate: string,
  extra: Partial<Project> = {}
): Project => ({
  id: `project-${slug}`,
  slug,
  title,
  description: null,
  username: 'ada',
  coverImage: null,
  createdDate: '2025-02-01T10:00:00Z',
  updatedDate,
  ...extra,
});

const PROJECTS: Project[] = [
  project('the-salt-road', 'The Salt Road', '2026-05-14T09:00:00Z', {
    description:
      'A surveyor walks the old trade route to prove it never existed.',
    coverImage: 'cover-salt.svg',
  }),
  project('night-ferry', 'Night Ferry', '2026-05-10T09:00:00Z', {
    coverImage: 'cover-ferry.svg',
  }),
  project('harbour-notes', 'Harbour Notes', '2026-04-02T09:00:00Z'),
  project(
    'tide-tables',
    'Tide Tables: A Field Guide to Leaving, Returning and Staying Put',
    '2026-03-11T09:00:00Z'
  ),
  project('worldbook', 'Worldbook', '2025-12-24T09:00:00Z'),
];

const SHARED: CollaboratedProject[] = [
  {
    projectId: 'project-glasshouse',
    projectTitle: 'The Glasshouse Murders',
    projectSlug: 'the-glasshouse-murders',
    ownerUsername: 'iris',
    role: CollaboratorRole.Editor,
    acceptedAt: Date.UTC(2026, 4, 12),
  },
  {
    projectId: 'project-anthology',
    projectTitle: 'Low Tide: An Anthology',
    projectSlug: 'low-tide',
    ownerUsername: 'lamplight-writers',
    role: CollaboratorRole.Viewer,
    acceptedAt: Date.UTC(2026, 3, 20),
  },
];

const INVITATIONS: PendingInvitation[] = [
  {
    projectId: 'project-orrery',
    projectTitle: 'The Brass Orrery',
    projectSlug: 'the-brass-orrery',
    ownerUsername: 'tomas',
    role: CollaboratorRole.Editor,
    invitedAt: Date.UTC(2026, 4, 13),
    invitedByUsername: 'tomas',
  },
];

const ANNOUNCEMENTS: ListPublicAnnouncements200ResponseInner[] = [
  {
    id: 'announcement-evening',
    title: 'Spring short story evening',
    content:
      'Bring up to two thousand words on the theme "low tide". Readings start at seven.',
    type: ListPublicAnnouncements200ResponseInnerType.Announcement,
    priority: ListPublicAnnouncements200ResponseInnerPriority.Normal,
    isPublic: true,
    publishedAt: '2026-05-12T12:00:00Z',
    expiresAt: null,
    createdAt: '2026-05-12T11:00:00Z',
    updatedAt: '2026-05-12T12:00:00Z',
    createdBy: 'user-admin',
  },
];

const GIGABYTE = 1024 ** 3;

const usage = (usedGigabytes: number): StorageUsage => ({
  enabled: true,
  usedBytes: usedGigabytes * GIGABYTE,
  quotaBytes: 2 * GIGABYTE,
  fraction: usedGigabytes / 2,
  overQuota: usedGigabytes > 2,
  overSoftLimit: usedGigabytes > 1.6,
  projects: [],
});

const SALT_COVER = cover(
  '#2b3a55',
  '#7d5a50',
  '<path d="M60 560 Q200 420 180 320 T300 80"/>'
);

const FERRY_COVER = cover(
  '#101a2e',
  '#23586b',
  '<circle cx="270" cy="170" r="60"/><path d="M80 430h240l-40 60H120z"/>'
);

/** A server home page: `api` changes what the server answers. */
const serverHome = (api: StoryRoutes = {}, options: StoryAppOptions = {}) =>
  storyApp({
    mode: 'server',
    api: {
      'GET /api/v1/projects': PROJECTS,
      'GET /api/v1/collaboration/invitations': [],
      'GET /api/v1/collaboration/collaborated': [],
      'GET /api/v1/announcements/unread-count': { count: 0 },
      'GET /api/v1/users/me/storage': { ...usage(0.4), enabled: false },
      'GET /api/v1/projects/ada/the-salt-road/cover': SALT_COVER,
      'GET /api/v1/media/ada/the-salt-road/cover-salt.svg': SALT_COVER,
      'GET /api/v1/projects/ada/night-ferry/cover': FERRY_COVER,
      'GET /api/v1/media/ada/night-ferry/cover-ferry.svg': FERRY_COVER,
      ...api,
    },
    // Two of the projects are kept on this device, the rest are not.
    setup: async () => {
      const activation = inject(ProjectActivationService);
      await activation.initialize();
      await activation.activate('ada/the-salt-road');
      await activation.activate('ada/harbour-notes');
    },
    ...options,
  });

const meta: Meta<HomeComponent> = {
  title: 'Pages/Home',
  component: HomeComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<HomeComponent>;

/** Several projects on a server; the faded ones aren't on this device yet. */
export const Projects: Story = { decorators: [serverHome()] };

/** The same projects on a phone. */
export const ProjectsPhone: Story = { ...Projects, globals: PHONE };

/** Other people's projects among your own, and an invitation to answer. */
export const SharedProjects: Story = {
  decorators: [
    serverHome({
      'GET /api/v1/collaboration/invitations': INVITATIONS,
      'GET /api/v1/collaboration/collaborated': SHARED,
    }),
  ],
};

/** Invitations and shared projects on a phone. */
export const SharedProjectsPhone: Story = { ...SharedProjects, globals: PHONE };

/** A pinned project comes first, whatever the order of the rest. */
export const Pinned: Story = {
  decorators: [serverHome()],
  beforeEach: () => {
    localStorage.setItem(
      PINNED_PROJECTS_STORAGE_KEY,
      JSON.stringify(['project-worldbook'])
    );
    return () => localStorage.removeItem(PINNED_PROJECTS_STORAGE_KEY);
  },
};

/** An account close to the storage its server allows. */
export const StorageNearlyFull: Story = {
  decorators: [serverHome({ 'GET /api/v1/users/me/storage': usage(1.8) })],
};

/** A browser profile: no sync button, and every project is on this device. */
export const LocalProfile: Story = {
  decorators: [
    storyApp({
      setup: async () => {
        const projects = inject(UnifiedProjectService);
        const { username } = STORY_USER;
        await projects.createProject(
          { title: 'Worldbuilding Demo', slug: 'worldbuilding-demo', username },
          'worldbuilding-demo'
        );
        await projects.createProject(
          { title: 'The Salt Road', slug: 'the-salt-road', username },
          'novel-empty'
        );
      },
    }),
  ],
};

/** A new browser profile, before the first project. */
export const NoProjects: Story = { decorators: [storyApp()] };

/** The first-project buttons on a phone. */
export const NoProjectsPhone: Story = { ...NoProjects, globals: PHONE };

/** A new device that is still fetching the list from cloud storage. */
export const CloudSyncing: Story = {
  decorators: [
    storyApp({
      mode: 'cloud',
      setup: () => inject(CloudSyncEngineService).status.set('syncing'),
    }),
  ],
};

/** A search that matches nothing. */
export const SearchNoMatch: Story = {
  decorators: [serverHome()],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findAllByTestId('project-card');
    await userEvent.type(
      canvas.getByRole('textbox', { name: /search/i }),
      'lighthouse'
    );
    await expect(await canvas.findByText('search_off')).toBeVisible();
  },
};

/** On a phone the search field takes over the header. */
export const SearchPhone: Story = {
  decorators: [serverHome()],
  globals: PHONE,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findAllByTestId('project-card');
    const open = canvas.queryByRole('button', { name: /search/i });
    // At full width the field is already there, and there is no such button.
    if (open) await userEvent.click(open);
    await userEvent.type(
      await canvas.findByRole('textbox', { name: /search/i }),
      'harbour'
    );
  },
};

/** The orders the grid can be in. */
export const SortMenu: Story = {
  decorators: [serverHome()],
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByTestId('sort-projects-button')
    );
    await expect(
      await screen.findByTestId('sort-projects-updated')
    ).toHaveAttribute('aria-checked', 'true');
  },
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [serverHome({ 'GET /api/v1/projects': API_PENDING })],
};

/** The server failed and there is no saved list to show instead. */
export const LoadError: Story = {
  decorators: [serverHome({ 'GET /api/v1/projects': apiError(500) })],
};

/** Without a connection, on a device that has seen no list yet. */
export const Offline: Story = {
  decorators: [
    applicationConfig({
      providers: [
        {
          provide: NetworkStatusService,
          useValue: { online: signal(false).asReadonly() },
        },
      ],
    }),
    serverHome({
      'GET /api/v1/projects': apiError(0),
      'GET /api/v1/collaboration/collaborated': apiError(0),
    }),
  ],
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByTestId('projects-error-state')
    ).toHaveTextContent("You're offline");
  },
};

/** What others share is there; the user's own projects are not. */
export const OwnProjectsMissing: Story = {
  decorators: [
    serverHome({
      'GET /api/v1/projects': apiError(500),
      'GET /api/v1/collaboration/collaborated': SHARED,
    }),
  ],
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByTestId('own-projects-missing')
    ).toBeVisible();
    await expect(canvas.getAllByTestId('project-card')[0]).toBeVisible();
  },
};

/** The same on a phone. */
export const OwnProjectsMissingPhone: Story = {
  ...OwnProjectsMissing,
  globals: PHONE,
};

/** Signed out of a server, with one of its public announcements. */
export const SignedOut: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      api: { 'GET /api/v1/announcements/public': ANNOUNCEMENTS },
    }),
  ],
};

/** The signed-out page on a phone. */
export const SignedOutPhone: Story = { ...SignedOut, globals: PHONE };
