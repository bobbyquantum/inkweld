import {
  type AdminListPendingUsers200ResponseInner,
  type PaginatedUsersResponse,
  type User,
} from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, within } from 'storybook/test';

import {
  API_PENDING,
  apiError,
  type StoryRequest,
  type StoryRoutes,
} from '../../../../testing/stories/story-api';
import { STORY_USER, storyApp } from '../../../../testing/stories/story-app';
import { AdminUsersComponent } from './users.component';

const member = (username: string, changes: Partial<User> = {}): User => ({
  id: `user-${username}`,
  username,
  name: null,
  email: `${username}@lamplight.example`,
  enabled: true,
  approved: true,
  isAdmin: false,
  hasAvatar: false,
  ...changes,
});

const USERS: User[] = [
  { ...STORY_USER, isAdmin: true },
  member('iris', { isAdmin: true }),
  member('tomas'),
  member('maximiliana-von-lindenberg', {
    email: 'maximiliana.von.lindenberg@correspondence.lamplight.example',
  }),
  member('quiet-reader', { enabled: false }),
  member('newcomer', { approved: false }),
];

const PENDING: AdminListPendingUsers200ResponseInner[] = [
  {
    id: 'user-newcomer',
    username: 'newcomer',
    email: 'newcomer@lamplight.example',
    approved: false,
    rejectedAt: null,
    enabled: true,
    isAdmin: false,
    githubId: null,
  },
  {
    id: 'user-latecomer',
    username: 'latecomer',
    email: 'latecomer@lamplight.example',
    approved: false,
    rejectedAt: null,
    enabled: true,
    isAdmin: false,
    githubId: null,
  },
];

const adminApp = (api: StoryRoutes = {}) =>
  storyApp({
    mode: 'server',
    user: { isAdmin: true },
    api: {
      'GET /api/v1/users': ({ url }: StoryRequest): PaginatedUsersResponse => {
        const search = url.searchParams.get('search') ?? '';
        const users = USERS.filter(user => user.username.includes(search));
        return search
          ? { users, total: users.length, hasMore: false }
          : { users, total: 48, hasMore: true };
      },
      'GET /api/v1/admin/users/pending': PENDING,
      'GET /api/v1/users/*/avatar': apiError(404),
      ...api,
    },
  });

/** Switch to the tab that lists everyone. */
async function showEveryone(canvasElement: HTMLElement): Promise<void> {
  const canvas = within(canvasElement);
  await userEvent.click(await canvas.findByTestId('stat-total-users-value'));
  await canvas.findByTestId('all-users-tab');
}

const meta: Meta<AdminUsersComponent> = {
  title: 'Admin/Users',
  component: AdminUsersComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<AdminUsersComponent>;

/** Two people waiting to be let in. */
export const Pending: Story = { decorators: [adminApp()] };

/** Nobody is waiting. */
export const NoPending: Story = {
  decorators: [adminApp({ 'GET /api/v1/admin/users/pending': [] })],
};

/** Everyone: admins, members, a disabled account and one not approved yet. */
export const AllUsers: Story = {
  decorators: [adminApp()],
  play: async ({ canvasElement }) => {
    await showEveryone(canvasElement);
    await expect(
      await within(canvasElement).findByTestId('user-card-quiet-reader')
    ).toBeInTheDocument();
  },
};

/** The list of everyone on a phone. */
export const AllUsersPhone: Story = {
  ...AllUsers,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** What an admin can do with another member's account. */
export const UserMenu: Story = {
  decorators: [adminApp()],
  play: async ({ canvasElement }) => {
    await showEveryone(canvasElement);
    await userEvent.click(
      await within(canvasElement).findByTestId('user-menu-tomas')
    );
    await expect(
      await screen.findByTestId('delete-user-tomas')
    ).toBeInTheDocument();
  },
};

/** A search that matches nobody. */
export const SearchNoMatch: Story = {
  decorators: [adminApp()],
  play: async ({ canvasElement }) => {
    await showEveryone(canvasElement);
    await userEvent.type(
      await within(canvasElement).findByTestId('user-search-input'),
      'margaret'
    );
    await within(canvasElement).findByTestId('all-users-empty');
  },
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [adminApp({ 'GET /api/v1/users': API_PENDING })],
};

/** The list could not be loaded. */
export const LoadError: Story = {
  decorators: [
    adminApp({ 'GET /api/v1/users': apiError(500, 'Database is locked') }),
  ],
};
