import { type AdminUserProjects } from '@inkweld/model/admin-user-projects';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { API_PENDING, apiError } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { AdminUserProjectsDialogComponent } from './admin-user-projects-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Admin User Projects',
};

export default meta;
type Story = StoryObj;

const MB = 1024 * 1024;

const PROJECTS: AdminUserProjects = {
  userId: 'user-tomas',
  username: 'tomas',
  projects: [
    {
      id: 'project-lantern',
      slug: 'the-lantern-ferry',
      title: 'The Lantern Ferry',
      dataBytes: 3.4 * MB,
      mediaBytes: 182 * MB,
      totalBytes: 185.4 * MB,
    },
    {
      id: 'project-long-title',
      slug: 'a-complete-and-mostly-true-history-of-the-river-towns',
      title:
        'A Complete and Mostly True History of the River Towns, Their Ferries and Their Ghosts',
      dataBytes: 11.8 * MB,
      mediaBytes: 640 * MB,
      totalBytes: 651.8 * MB,
    },
    {
      id: 'project-notes',
      slug: 'loose-notes',
      title: 'Loose Notes',
      dataBytes: 48 * 1024,
      mediaBytes: 0,
      totalBytes: 48 * 1024,
    },
  ],
  totalDataBytes: 15.25 * MB,
  totalMediaBytes: 822 * MB,
  totalBytes: 837.25 * MB,
  syncQuotaBytes: null,
  effectiveQuotaBytes: 1024 * MB,
  instanceDefaultQuotaBytes: 1024 * MB,
  quotaEnforced: true,
};

/** The dialog for Tomas, with the server's `answer` for his projects. */
function userProjects(answer: unknown): Story {
  const story = dialogStory(AdminUserProjectsDialogComponent, {
    data: { userId: PROJECTS.userId, username: PROJECTS.username },
    width: '600px',
  });
  return {
    ...story,
    decorators: [
      story.decorators ?? [],
      storyApp({
        mode: 'server',
        user: { isAdmin: true },
        api: { 'GET /api/v1/admin/users/*/projects': answer },
      }),
    ].flat(),
  };
}

/** Three projects, on the server's default allowance. */
export const Default: Story = userProjects(PROJECTS);

/** An allowance of the user's own, on a server that doesn't enforce limits. */
export const CustomAllowance: Story = userProjects({
  ...PROJECTS,
  syncQuotaBytes: 5120 * MB,
  effectiveQuotaBytes: 5120 * MB,
  quotaEnforced: false,
});

/** Turning off the default starts from the allowance in force. */
export const EditAllowance: Story = {
  ...userProjects(PROJECTS),
  play: async () => {
    await userEvent.click(await screen.findByRole('checkbox'));
    await expect(await screen.findByTestId('admin-quota-input')).toHaveValue(
      1024
    );
  },
};

/** A user who hasn't started a project. */
export const NoProjects: Story = userProjects({
  ...PROJECTS,
  projects: [],
  totalDataBytes: 0,
  totalMediaBytes: 0,
  totalBytes: 0,
});

/** While the server adds up the sizes. */
export const Loading: Story = userProjects(API_PENDING);

/** The sizes couldn't be loaded. */
export const LoadFailed: Story = userProjects(apiError(500));

/** On a phone. */
export const Phone: Story = {
  ...userProjects(PROJECTS),
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
