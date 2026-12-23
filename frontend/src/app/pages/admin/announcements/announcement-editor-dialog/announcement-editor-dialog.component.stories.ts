import { type MatDialogConfig } from '@angular/material/dialog';
import { type Announcement } from '@services/announcement/announcement.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { API_PENDING } from '../../../../../testing/stories/story-api';
import { storyApp } from '../../../../../testing/stories/story-app';
import { dialogStory } from '../../../../../testing/stories/story-dialog';
import {
  AnnouncementEditorDialogComponent,
  type AnnouncementEditorDialogData,
} from './announcement-editor-dialog.component';

const ANNOUNCEMENT: Announcement = {
  id: 'maintenance',
  title: 'Server moves house on Sunday night',
  content:
    'Sync will be off from 22:00 to midnight. Your changes are saved on your device and catch up afterwards.',
  type: 'maintenance',
  priority: 'high',
  isPublic: true,
  publishedAt: '2026-05-01T12:00:00Z',
  expiresAt: '2026-05-04T12:00:00Z',
  createdAt: '2026-05-01T10:00:00Z',
  updatedAt: '2026-05-01T10:00:00Z',
  createdBy: 'user-ada',
};

const opened = (
  data: AnnouncementEditorDialogData
): MatDialogConfig<AnnouncementEditorDialogData> => ({
  width: '600px',
  maxHeight: '90vh',
  data,
});

const meta: Meta = {
  title: 'Admin/Announcement Editor',
  decorators: [
    storyApp({
      mode: 'server',
      user: { isAdmin: true },
      api: { 'PUT /api/v1/admin/announcements/*': API_PENDING },
    }),
  ],
};

export default meta;
type Story = StoryObj;

const create = dialogStory(
  AnnouncementEditorDialogComponent,
  opened({ mode: 'create' })
);
const edit = dialogStory(
  AnnouncementEditorDialogComponent,
  opened({ mode: 'edit', announcement: ANNOUNCEMENT })
);

/** A new announcement: public and of normal priority until changed. */
export const Create: Story = { ...create };

/** Leaving the required fields empty. */
export const MissingFields: Story = {
  ...create,
  play: async () => {
    await userEvent.click(
      await screen.findByTestId('announcement-title-input')
    );
    await userEvent.click(screen.getByTestId('announcement-content-input'));
    await userEvent.tab();
    await expect(await screen.findByText('Content is required')).toBeVisible();
    await expect(screen.getByTestId('announcement-submit-btn')).toBeDisabled();
  },
};

/** Changing one that exists. */
export const Edit: Story = { ...edit };

/** The change is being saved. */
export const Saving: Story = {
  ...edit,
  play: async () => {
    const submit = await screen.findByTestId('announcement-submit-btn');
    await userEvent.click(submit);
    await expect(submit).toBeDisabled();
  },
};
