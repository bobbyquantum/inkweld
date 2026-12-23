import {
  type ListAnnouncements200ResponseInner,
  ListAnnouncements200ResponseInnerPriority,
  ListAnnouncements200ResponseInnerType,
} from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { API_PENDING, apiError } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { MessagesComponent } from './messages.component';

const LIST = 'GET /api/v1/announcements';

const MESSAGES: ListAnnouncements200ResponseInner[] = [
  {
    id: 'message-maintenance',
    title: 'Server moves house on Sunday night',
    content:
      'Sync will be off from 22:00 to midnight while we move to the new machine. Keep writing: your changes are saved on your device and catch up afterwards.',
    type: ListAnnouncements200ResponseInnerType.Maintenance,
    priority: ListAnnouncements200ResponseInnerPriority.High,
    isPublic: true,
    publishedAt: '2026-05-14T18:00:00Z',
    expiresAt: null,
    createdAt: '2026-05-14T17:30:00Z',
    updatedAt: '2026-05-14T18:00:00Z',
    createdBy: 'user-admin',
    isRead: false,
    readAt: null,
  },
  {
    id: 'message-update',
    title: 'Timelines can now use your own calendar',
    content:
      'Give your world its own months and moons under Project settings, then pick it when you make a timeline.',
    type: ListAnnouncements200ResponseInnerType.Update,
    priority: ListAnnouncements200ResponseInnerPriority.Normal,
    isPublic: false,
    publishedAt: '2026-05-02T09:00:00Z',
    expiresAt: null,
    createdAt: '2026-05-02T08:00:00Z',
    updatedAt: '2026-05-02T09:00:00Z',
    createdBy: 'user-admin',
    isRead: false,
    readAt: null,
  },
  {
    id: 'message-club',
    title: 'Spring short story evening',
    content:
      'Bring up to two thousand words on the theme "low tide". Readings start at seven in the back room of the library.',
    type: ListAnnouncements200ResponseInnerType.Announcement,
    priority: ListAnnouncements200ResponseInnerPriority.Low,
    isPublic: true,
    publishedAt: '2026-03-20T12:00:00Z',
    expiresAt: null,
    createdAt: '2026-03-20T11:00:00Z',
    updatedAt: '2026-03-20T12:00:00Z',
    createdBy: 'user-admin',
    isRead: true,
    readAt: '2026-03-21T08:00:00Z',
  },
];

const meta: Meta<MessagesComponent> = {
  title: 'Pages/Messages',
  component: MessagesComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<MessagesComponent>;

/** Two unread messages above one already read. */
export const Default: Story = {
  decorators: [storyApp({ mode: 'server', api: { [LIST]: MESSAGES } })],
};

/** Everything read: the "mark all" button is gone. */
export const AllRead: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      api: {
        [LIST]: MESSAGES.map(message => ({
          ...message,
          isRead: true,
          readAt: '2026-05-15T08:00:00Z',
        })),
      },
    }),
  ],
};

/** The same messages on a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** No messages yet. */
export const Empty: Story = {
  decorators: [storyApp({ mode: 'server', api: { [LIST]: [] } })],
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [storyApp({ mode: 'server', api: { [LIST]: API_PENDING } })],
};

/** The messages could not be loaded. */
export const LoadError: Story = {
  decorators: [storyApp({ mode: 'server', api: { [LIST]: apiError(500) } })],
};
