import {
  type ActivityEventType,
  type UserActivityEvent,
  type UserActivityResponse,
} from '@models/activity-event';
import { type UserStatsResponse } from '@models/writing-stats';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { API_PENDING } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { WritingStatsWidgetComponent } from './writing-stats-widget.component';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const event = (
  eventType: ActivityEventType,
  entityName: string,
  username: string,
  age: number,
  project = 'The Night Ferry'
): UserActivityEvent => ({
  id: `${eventType}-${age}`,
  projectId: project,
  userId: `user-${username}`,
  username,
  eventType,
  entityId: 'entity',
  entityName,
  metadata: null,
  createdAt: Date.now() - age,
  projectSlug: project.toLowerCase().replaceAll(' ', '-'),
  projectTitle: project,
  projectOwnerUsername: 'ada',
});

const ACTIVITY: UserActivityResponse = {
  events: [
    event('document_edit', 'The Far Landing', 'ada', 0.5 * HOUR),
    event('comment_thread_created', 'Low Water', 'imogen', 3 * HOUR),
    event('snapshot_created', 'Low Water', 'ada', DAY),
    event('element_created', 'Tomas Reyne', 'imogen', 2 * DAY),
    event(
      'worldbuilding_updated',
      'Lunara, Lady of the Silver Moon',
      'ada',
      5 * DAY,
      'The Cartographer of Unremembered Coastlines and Other Improbable Voyages'
    ),
    event('file_published', 'Submission Manuscript', 'ada', 9 * DAY),
  ],
  nextBefore: null,
};

const STATS: UserStatsResponse = {
  windowDays: 30,
  projectCount: 3,
  totalWords: 18452,
  daily: [
    { day: '2026-12-01', words: 1204 },
    { day: '2026-12-02', words: 0 },
    { day: '2026-12-03', words: 3380 },
    { day: '2026-12-04', words: 868 },
  ],
};

const EMPTY_STATS: UserStatsResponse = {
  windowDays: 30,
  projectCount: 0,
  totalWords: 0,
  daily: [],
};

const widget = (stats: unknown, activity: unknown) =>
  storyApp({
    mode: 'server',
    api: {
      'GET /api/v1/stats/me': stats,
      'GET /api/v1/activity/me': activity,
    },
  });

const meta: Meta<WritingStatsWidgetComponent> = {
  title: 'Components/Writing Stats Widget',
  component: WritingStatsWidgetComponent,
};

export default meta;
type Story = StoryObj<WritingStatsWidgetComponent>;

/** Totals for the last 30 days and the latest activity in every project. */
export const Default: Story = { decorators: [widget(STATS, ACTIVITY)] };

/** A new account that hasn't written anything yet. */
export const Empty: Story = {
  decorators: [widget(EMPTY_STATS, { events: [], nextBefore: null })],
};

/** While the totals load. */
export const Loading: Story = {
  decorators: [widget(API_PENDING, API_PENDING)],
};

/** The widget on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [widget(STATS, ACTIVITY)],
};
