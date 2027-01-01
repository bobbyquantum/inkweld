import { inject } from '@angular/core';
import { ElementType } from '@inkweld/index';
import {
  type ActivityEventType,
  type ProjectActivityEvent,
  type ProjectActivityResponse,
} from '@models/activity-event';
import { type ProjectStatsResponse } from '@models/writing-stats';
import { ProjectStateService } from '@services/project/project-state.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { AUTO_SNAPSHOT_NAME_PREFIX } from '@utils/auto-snapshot-name';
import { expect, within } from 'storybook/test';

import {
  API_PENDING,
  apiError,
  type StoryRoutes,
} from '../../../../../testing/stories/story-api';
import {
  projectTab,
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../../../testing/stories/story-app';
import { ActivityTabComponent } from './activity-tab.component';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const PROJECT_PATH = `${STORY_USER.username}/${STORY_PROJECT_SLUG}`;

/** [event, who, what, element id, how long ago] */
type EventRow = [
  ActivityEventType,
  string | null,
  string | null,
  string | null,
  number,
];

/** What the server records of these has an id of its own, and names its text. */
const ABOUT_TEXTS: ReadonlySet<ActivityEventType> = new Set([
  'comment_thread_created',
  'comment_reply_added',
  'snapshot_created',
]);

const ROWS: EventRow[] = [
  ['document_edit', 'ada', 'Low Water', 'doc-low-water', 0.2 * HOUR],
  ['comment_thread_created', 'tomas', null, 'doc-low-water', 2 * HOUR],
  ['comment_reply_added', 'ada', null, 'doc-low-water', 3 * HOUR],
  ['worldbuilding_updated', 'ada', 'Elias Quill', 'char-elias', 5 * HOUR],
  ['relationship_created', 'ada', 'brother of Ada Quill', null, 5.5 * HOUR],
  ['element_created', 'ada', 'The Far Landing', 'loc-landing', DAY],
  ['element_deleted', 'tomas', 'Old ending', null, 1.2 * DAY],
  ['snapshot_created', 'ada', 'Before the big cut', 'doc-low-water', 2 * DAY],
  [
    'snapshot_created',
    'ada',
    `${AUTO_SNAPSHOT_NAME_PREFIX} Low Water — Jun 1, 2026`,
    'doc-low-water',
    2.5 * DAY,
  ],
  // In a chapter that was deleted since
  ['comment_thread_created', 'tomas', null, 'doc-old-ending', 2.8 * DAY],
  ['file_published', 'ada', 'the-night-ferry.epub', null, 3 * DAY],
  ['collaborator_joined', 'tomas', null, null, 6 * DAY],
  ['collaborator_invited', 'ada', 'tomas', null, 7 * DAY],
  ['elements_reorganized', null, null, null, 9 * DAY],
];

function events(): ProjectActivityEvent[] {
  return ROWS.map(([eventType, username, entityName, entityId, ago], i) => ({
    id: `event-${i}`,
    projectId: 'project-ferry',
    userId: username && `user-${username}`,
    username,
    eventType,
    entityName,
    ...(ABOUT_TEXTS.has(eventType)
      ? {
          entityId: `comment-or-snapshot-${i}`,
          metadata: {
            documentId: `${PROJECT_PATH.replace('/', ':')}:${entityId}`,
          },
        }
      : { entityId, metadata: null }),
    createdAt: Date.now() - ago,
  }));
}

/** A month of writing: weekends off and one very good Sunday. */
const DAILY_WORDS = [
  420, 610, 0, 0, 380, 905, 740, 210, 0, 0, 655, 1120, 300, 0, 480, 0, 2140,
  560, 720, 95, 0, 0, 0, 810, 640, 390, 0, 1010, 450, 330,
];

function stats(words: number[] = DAILY_WORDS): ProjectStatsResponse {
  const totalWords = words.reduce((sum, day) => sum + day, 0);
  return {
    projectId: 'project-ferry',
    windowDays: 30,
    totalWords,
    daily: words.map((count, i) => ({
      day: new Date(Date.now() - (words.length - 1 - i) * DAY)
        .toISOString()
        .slice(0, 10),
      words: count,
    })),
    contributors: totalWords
      ? [
          { userId: 'user-ada', username: 'ada', words: totalWords - 2600 },
          { userId: 'user-tomas', username: 'tomas', words: 2600 },
        ]
      : [],
  };
}

const ACTIVITY = `GET /api/v1/activity/projects/${PROJECT_PATH}`;
const STATS = `GET /api/v1/stats/projects/${PROJECT_PATH}`;

const FEED: ProjectActivityResponse = { events: events(), nextBefore: 1 };

/** Opens a server project whose elements the feed can link to. */
function openServerProject(): void {
  const state = inject(ProjectStateService);
  state.elements.set(
    [
      { id: 'doc-low-water', name: 'Low Water', type: ElementType.Item },
      {
        id: 'char-elias',
        name: 'Elias Quill',
        type: ElementType.Worldbuilding,
      },
      {
        id: 'loc-landing',
        name: 'The Far Landing',
        type: ElementType.Worldbuilding,
      },
    ].map((element, order) => ({
      ...element,
      order,
      level: 0,
      parentId: null,
      expandable: false,
      version: 0,
      metadata: {},
    }))
  );
  state.project.set({
    id: 'project-ferry',
    slug: STORY_PROJECT_SLUG,
    title: 'The Night Ferry',
    username: STORY_USER.username,
    createdDate: '2026-01-12T09:00:00.000Z',
    updatedDate: '2026-06-01T09:00:00.000Z',
  });
}

const activityApp = (api: StoryRoutes) =>
  storyApp({ mode: 'server', api, setup: openServerProject });

const meta: Meta<ActivityTabComponent> = {
  title: 'Project/Activity Tab',
  component: ActivityTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
};

export default meta;
type Story = StoryObj<ActivityTabComponent>;

/** The month's writing on top, then what everyone did, newest first. */
export const Feed: Story = {
  decorators: [activityApp({ [ACTIVITY]: FEED, [STATS]: stats() })],
  play: async ({ canvas }) => {
    const entries = await canvas.findAllByTestId('event-item');
    const comment = within(entries[1]);
    await expect(comment.getByTestId('event-element-link')).toHaveTextContent(
      'Low Water'
    );
  },
};

/** The same feed on a phone. */
export const Phone: Story = {
  ...Feed,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** A project nobody has worked on yet. */
export const Empty: Story = {
  decorators: [
    activityApp({
      [ACTIVITY]: { events: [], nextBefore: null },
      [STATS]: stats(DAILY_WORDS.map(() => 0)),
    }),
  ],
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [activityApp({ [ACTIVITY]: API_PENDING, [STATS]: API_PENDING })],
};

/** The server can't be reached: the feed offers a retry. */
export const LoadFailed: Story = {
  decorators: [
    activityApp({ [ACTIVITY]: apiError(500), [STATS]: apiError(500) }),
  ],
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByTestId('activity-error-state')
    ).toBeVisible();
  },
};
