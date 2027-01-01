import {
  type ProfileActivityDay,
  type ProfileActivityYear,
  ProfileBackgroundPlainKind,
  ProfileBackgroundPresetKind,
  ProfileBackgroundPresetPresetId,
  ProfileVisibility,
  type UserProfile,
} from '@inkweld/index';
import { type UserActivityResponse } from '@models/activity-event';
import { type UserStatsResponse } from '@models/writing-stats';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import {
  API_PENDING,
  apiError,
  type StoryRoutes,
} from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { UserProfileComponent } from './user-profile.component';

const HOUR = 60 * 60 * 1000;
const YEAR = new Date().getFullYear();

/** Writing on some days of the year so far, more on some than on others. */
const DAYS: ProfileActivityDay[] = Array.from({ length: 365 }, (_, i) => {
  const date = new Date(Date.UTC(YEAR, 0, 1 + i));
  const writes = date.getTime() < Date.now() && (i * 7) % 11 < 6;
  return {
    day: date.toISOString().slice(0, 10),
    words: writes ? 150 + ((i * 389) % 1900) : 0,
    sessions: writes ? 1 + (i % 3) : 0,
  };
});

const ACTIVITY: ProfileActivityYear = {
  year: YEAR,
  timeZone: 'Europe/London',
  days: DAYS,
  totalWords: DAYS.reduce((sum, day) => sum + day.words, 0),
  activeDays: DAYS.filter(day => day.words > 0).length,
  longestStreak: 12,
  currentStreak: 3,
  availableYears: [YEAR, YEAR - 1],
};

const STATS: UserStatsResponse = {
  windowDays: 30,
  projectCount: 3,
  totalWords: 18_430,
  daily: Array.from({ length: 30 }, (_, i) => ({
    day: new Date(Date.now() - (29 - i) * 24 * HOUR).toISOString().slice(0, 10),
    words: i % 4 === 0 ? 0 : 200 + ((i * 271) % 1300),
  })),
};

const EVENTS: UserActivityResponse = {
  nextBefore: null,
  events: [
    {
      id: 'event-edit',
      projectId: 'project-salt-road',
      userId: 'user-ada',
      username: 'ada',
      eventType: 'document_edit',
      entityId: 'chapter-9',
      entityName: 'Chapter 9: Low Water',
      metadata: { words: 812 },
      createdAt: Date.now() - 2 * HOUR,
      projectSlug: 'the-salt-road',
      projectTitle: 'The Salt Road',
      projectOwnerUsername: 'ada',
    },
    {
      id: 'event-comment',
      projectId: 'project-night-ferry',
      userId: 'user-iris',
      username: 'iris',
      eventType: 'comment_thread_created',
      entityId: 'thread-1',
      entityName: null,
      metadata: { documentId: 'iris:night-ferry:chapter-2' },
      createdAt: Date.now() - 26 * HOUR,
      projectSlug: 'night-ferry',
      projectTitle: 'Night Ferry',
      projectOwnerUsername: 'iris',
    },
  ],
};

const OWN_PROFILE: UserProfile = {
  username: 'ada',
  name: 'Ada Quill',
  bio: 'Writes about harbours, ferries and the people who miss them. Two novels, one of them finished.',
  hasAvatar: false,
  isOwner: true,
  appearance: {
    background: { kind: ProfileBackgroundPlainKind.Plain },
    hasBanner: false,
  },
  sections: { activity: true, projects: true },
  visibility: {
    profile: ProfileVisibility.Members,
    activity: ProfileVisibility.Members,
    projects: ProfileVisibility.Public,
  },
  projects: [
    {
      slug: 'the-salt-road',
      title: 'The Salt Road',
      description:
        'A surveyor walks the old trade route to prove it never existed.',
      updatedDate: Date.now() - 2 * HOUR,
      isPublic: true,
      hasAccess: true,
    },
    {
      slug: 'harbour-notes',
      title: 'Harbour Notes',
      description: null,
      updatedDate: Date.now() - 90 * HOUR,
      isPublic: false,
      hasAccess: true,
    },
    {
      slug: 'tide-tables',
      title: 'Tide Tables: A Field Guide to Leaving',
      description:
        'Twelve linked stories, one for each month, all set on the same half mile of beach.',
      updatedDate: Date.now() - 900 * HOUR,
      isPublic: false,
      hasAccess: true,
    },
  ],
};

const VISITOR_PROFILE: UserProfile = {
  ...OWN_PROFILE,
  username: 'iris',
  name: 'Iris Marlowe',
  bio: 'Night owl. Crime novels, mostly on trains.',
  isOwner: false,
  visibility: undefined,
  projects: OWN_PROFILE.projects?.map(project => ({
    ...project,
    hasAccess: false,
  })),
};

/** A banner needing no network: a dark sea under a low sun. */
const BANNER = new Blob(
  [
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="300">
      <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#28334f"/><stop offset="1" stop-color="#d98b5f"/>
      </linearGradient></defs>
      <rect width="1200" height="300" fill="url(#sky)"/>
      <circle cx="840" cy="205" r="42" fill="#f6dcae"/>
      <rect y="210" width="1200" height="90" fill="#1d2b3a"/>
    </svg>`,
  ],
  { type: 'image/svg+xml' }
);

const ownerRoutes = (profile: UserProfile): StoryRoutes => ({
  'GET /api/v1/users/ada/profile': profile,
  'GET /api/v1/users/ada/activity': ACTIVITY,
  'GET /api/v1/users/ada/banner': BANNER,
  'GET /api/v1/stats/me': STATS,
  'GET /api/v1/activity/me': EVENTS,
});

const visiting = (api: StoryRoutes, signedIn = true) =>
  storyApp({
    mode: 'server',
    user: signedIn ? {} : null,
    route: { params: { username: 'iris' } },
    api,
  });

const meta: Meta<UserProfileComponent> = {
  title: 'Pages/User Profile',
  component: UserProfileComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<UserProfileComponent>;

/** Your own profile, with edit buttons and your writing statistics. */
export const Own: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      route: { params: { username: 'ada' } },
      api: ownerRoutes(OWN_PROFILE),
    }),
  ],
};

/** Your own profile on a phone. */
export const OwnPhone: Story = {
  ...Own,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** A banner and a backdrop picked by the owner. */
export const Customised: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      route: { params: { username: 'ada' } },
      api: ownerRoutes({
        ...OWN_PROFILE,
        appearance: {
          background: {
            kind: ProfileBackgroundPresetKind.Preset,
            presetId: ProfileBackgroundPresetPresetId.Dusk,
          },
          hasBanner: true,
        },
      }),
    }),
  ],
};

/** Someone else's profile: of their projects only the public one can be opened. */
export const Visitor: Story = {
  decorators: [
    visiting({
      'GET /api/v1/users/iris/profile': VISITOR_PROFILE,
      'GET /api/v1/users/iris/activity': ACTIVITY,
    }),
  ],
};

/** A new member with no name, bio or projects. */
export const Bare: Story = {
  decorators: [
    visiting({
      'GET /api/v1/users/iris/profile': {
        ...VISITOR_PROFILE,
        name: null,
        bio: null,
        sections: { activity: false, projects: true },
        projects: [],
      } satisfies UserProfile,
    }),
  ],
};

/** A browser profile, which has no server to count words or keep a banner. */
export const LocalProfile: Story = {
  decorators: [
    storyApp({
      project: 'novel-empty',
      route: { params: { username: 'ada' } },
    }),
  ],
};

/** The owner keeps it private; signed out, a hint suggests signing in. */
export const Private: Story = {
  decorators: [
    visiting({ 'GET /api/v1/users/iris/profile': apiError(403) }, false),
  ],
};

/** Nobody has that username. */
export const NotFound: Story = {
  decorators: [visiting({ 'GET /api/v1/users/iris/profile': apiError(404) })],
};

/** The server failed. */
export const LoadError: Story = {
  decorators: [visiting({ 'GET /api/v1/users/iris/profile': apiError(500) })],
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [visiting({ 'GET /api/v1/users/iris/profile': API_PENDING })],
};
