import type { AnnouncementWithReadStatus } from '@services/announcement/announcement.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { AnnouncementCardComponent } from './announcement-card.component';

const update: AnnouncementWithReadStatus = {
  id: 'ann-corkboard',
  title: 'Corkboard and outline views',
  content:
    '<p>Folders now open as a <strong>corkboard</strong> of index cards. ' +
    'Drag the cards to reorder your scenes, or switch to the outline to see ' +
    'word counts and status side by side.</p>',
  type: 'update',
  priority: 'normal',
  isPublic: true,
  publishedAt: '2026-03-02T09:00:00Z',
  expiresAt: null,
  createdAt: '2026-03-01T16:20:00Z',
  updatedAt: '2026-03-01T16:20:00Z',
  createdBy: 'user-ada',
  isRead: false,
  readAt: null,
};

const meta: Meta<AnnouncementCardComponent> = {
  title: 'Components/Announcement Card',
  component: AnnouncementCardComponent,
  tags: ['autodocs'],
  args: { announcement: update, showReadStatus: false, compact: false },
};

export default meta;
type Story = StoryObj<AnnouncementCardComponent>;

/** As visitors see it, with no read status. */
export const Update: Story = {};

/** Not read yet: highlighted, with a button to mark it as read. */
export const Unread: Story = { args: { showReadStatus: true } };

/** Read already. */
export const Read: Story = {
  args: {
    showReadStatus: true,
    announcement: { ...update, isRead: true, readAt: '2026-03-02T11:15:00Z' },
  },
};

/** An unread high-priority maintenance notice. */
export const HighPriorityMaintenance: Story = {
  args: {
    showReadStatus: true,
    announcement: {
      ...update,
      id: 'ann-maintenance',
      title: 'Server maintenance on Sunday night',
      content:
        '<p>Inkweld will be offline from 22:00 to 23:00 UTC while we move to ' +
        'a new server. You can keep writing: changes are saved in your ' +
        'browser and sync when we are back.</p>',
      type: 'maintenance',
      priority: 'high',
    },
  },
};

/** Typed as plain text: its lines stay apart and a long address wraps. */
export const PlainText: Story = {
  args: {
    announcement: {
      ...update,
      id: 'ann-plain-text',
      title: 'Writing sprint on Saturday',
      content:
        'We start at 10:00.\nBring a scene to finish.\n' +
        `https://sprints.example/${'saturday-'.repeat(30)}`,
    },
  },
  play: async ({ canvasElement }) => {
    const content = canvasElement.querySelector('.announcement-content')!;
    const lines = document.createRange();
    lines.selectNodeContents(content);
    const tops = new Set([...lines.getClientRects()].map(line => line.top));
    await expect(tops.size).toBeGreaterThan(3);
    await expect(content.scrollWidth).toBeLessThanOrEqual(content.clientWidth);
  },
};

/** The compact card cuts long text short. */
export const CompactLongText: Story = {
  args: {
    compact: true,
    announcement: {
      ...update,
      id: 'ann-challenge',
      title:
        'The spring novella challenge starts on the first of April, and everyone on this server is invited to join',
      content:
        '<p>Write a novella of 20,000 words in thirty days. Pick any genre, ' +
        'start from a blank page or from one of the templates, and set a ' +
        'daily goal in your project.</p>' +
        '<p>There is a shared project for daily check-ins, and three ' +
        'weekend sprints for anyone who works better in company.</p>' +
        '<ul><li>Outline by 7 April</li><li>Halfway by 15 April</li>' +
        '<li>Finished draft by 30 April</li></ul>',
      type: 'announcement',
      priority: 'low',
    },
  },
};
