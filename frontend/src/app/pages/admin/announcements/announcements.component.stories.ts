import {
  type ListPublicAnnouncements200ResponseInner,
  ListPublicAnnouncements200ResponseInnerPriority,
  ListPublicAnnouncements200ResponseInnerType,
} from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { API_PENDING, apiError } from '../../../../testing/stories/story-api';
import { storyApp } from '../../../../testing/stories/story-app';
import { AdminAnnouncementsComponent } from './announcements.component';

const announcement = (
  id: string,
  changes: Partial<ListPublicAnnouncements200ResponseInner>
): ListPublicAnnouncements200ResponseInner => ({
  id,
  title: '',
  content: '',
  type: ListPublicAnnouncements200ResponseInnerType.Announcement,
  priority: ListPublicAnnouncements200ResponseInnerPriority.Normal,
  isPublic: true,
  publishedAt: null,
  expiresAt: null,
  createdAt: '2026-05-01T10:00:00Z',
  updatedAt: '2026-05-01T10:00:00Z',
  createdBy: 'user-ada',
  ...changes,
});

const ANNOUNCEMENTS = [
  announcement('maintenance', {
    title: 'Server moves house on Sunday night',
    content:
      'Sync will be off from 22:00 to midnight. Your changes are saved on your device and catch up afterwards.',
    type: ListPublicAnnouncements200ResponseInnerType.Maintenance,
    priority: ListPublicAnnouncements200ResponseInnerPriority.High,
    publishedAt: '2026-05-01T12:00:00Z',
  }),
  announcement('calendars', {
    title: 'Timelines can now use your own calendar',
    content: 'Give your world its own months and moons under Project settings.',
    type: ListPublicAnnouncements200ResponseInnerType.Update,
    isPublic: false,
    publishedAt: '2099-01-01T09:00:00Z',
  }),
  announcement('evening', {
    title: 'Spring short story evening',
    content: 'Bring up to two thousand words on the theme "low tide".',
    publishedAt: '2026-03-01T09:00:00Z',
    expiresAt: '2026-03-21T00:00:00Z',
  }),
  announcement('retreat', {
    title: 'Autumn retreat: who is coming?',
    content: 'Still waiting for the price of the cottage.',
    isPublic: false,
  }),
];

const withAnnouncements = (answer: unknown) =>
  storyApp({
    mode: 'server',
    user: { isAdmin: true },
    api: { 'GET /api/v1/admin/announcements': answer },
  });

const meta: Meta<AdminAnnouncementsComponent> = {
  title: 'Admin/Announcements',
  component: AdminAnnouncementsComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<AdminAnnouncementsComponent>;

/** One of each: published, scheduled, expired and draft. */
export const Default: Story = {
  decorators: [withAnnouncements(ANNOUNCEMENTS)],
};

/** The same cards on a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** Nothing announced yet. */
export const Empty: Story = { decorators: [withAnnouncements([])] };

/** Waiting for the server. */
export const Loading: Story = { decorators: [withAnnouncements(API_PENDING)] };

/** The announcements could not be loaded. */
export const LoadError: Story = {
  decorators: [withAnnouncements(apiError(500))],
};
