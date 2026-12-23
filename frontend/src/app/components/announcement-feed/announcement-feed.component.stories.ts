import type { Announcement } from '@services/announcement/announcement.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { API_PENDING } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { AnnouncementFeedComponent } from './announcement-feed.component';

const base = {
  isPublic: true,
  expiresAt: null,
  createdAt: '2026-03-01T16:20:00Z',
  updatedAt: '2026-03-01T16:20:00Z',
  createdBy: 'user-ada',
};

const announcements: Announcement[] = [
  {
    ...base,
    id: 'ann-maintenance',
    title: 'Server maintenance on Sunday night',
    content:
      '<p>Inkweld will be offline from 22:00 to 23:00 UTC. You can keep ' +
      'writing; changes sync when we are back.</p>',
    type: 'maintenance',
    priority: 'high',
    publishedAt: '2026-03-05T08:00:00Z',
  },
  {
    ...base,
    id: 'ann-corkboard',
    title: 'Corkboard and outline views',
    content:
      '<p>Folders now open as a corkboard of index cards, or as an outline ' +
      'with word counts.</p>',
    type: 'update',
    priority: 'normal',
    publishedAt: '2026-03-02T09:00:00Z',
  },
  {
    ...base,
    id: 'ann-challenge',
    title: 'Spring novella challenge',
    content: '<p>Twenty thousand words in April. Everyone is welcome.</p>',
    type: 'announcement',
    priority: 'low',
    publishedAt: '2026-02-20T09:00:00Z',
  },
];

const feed = (answer: unknown) =>
  storyApp({
    mode: 'server',
    user: null,
    api: { 'GET /api/v1/announcements/public': answer },
  });

const meta: Meta<AnnouncementFeedComponent> = {
  title: 'Components/Announcement Feed',
  component: AnnouncementFeedComponent,
  // As on the welcome page
  args: { maxItems: 5, compact: false },
};

export default meta;
type Story = StoryObj<AnnouncementFeedComponent>;

/** The server's public announcements on the welcome page. */
export const Default: Story = { decorators: [feed(announcements)] };

/** Waiting for the server. */
export const Loading: Story = { decorators: [feed(API_PENDING)] };

/** With nothing to announce, the feed takes no space at all. */
export const Empty: Story = {
  decorators: [feed([])],
  play: async ({ canvas }) => {
    await expect(canvas.queryByTestId('announcement-feed')).toBeNull();
  },
};
