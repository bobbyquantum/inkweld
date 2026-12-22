import {
  type Passkey,
  ProfileVisibility,
  type StorageUsage,
  UserAuthProvider,
} from '@inkweld/index';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import {
  storyApp,
  type StoryAppOptions,
} from '../../../../../testing/stories/story-app';
import { AccountSettingsComponent } from './account-settings.component';

const MB = 1024 * 1024;

const usage = (megabytes: number): StorageUsage => ({
  enabled: true,
  usedBytes: megabytes * MB,
  quotaBytes: 500 * MB,
  fraction: megabytes / 500,
  overSoftLimit: megabytes >= 400,
  overQuota: megabytes >= 500,
  projects: [],
});

const passkey: Passkey = {
  id: 'pk-laptop',
  credentialId: 'Y3JlZC1sYXB0b3A',
  name: 'Writing laptop',
  deviceType: 'multiDevice',
  backedUp: true,
  createdAt: Date.parse('2025-09-14T10:00:00Z') / 1000,
  lastUsedAt: Date.parse('2026-03-02T08:30:00Z') / 1000,
};

/** An account on a server that has used some of its storage. */
const onServer = (
  { user, features }: Pick<StoryAppOptions, 'user' | 'features'>,
  megabytes = 128
) =>
  storyApp({
    mode: 'server',
    user,
    features,
    api: {
      'GET /api/v1/users/me/storage': usage(megabytes),
      'GET /api/v1/auth/passkeys': {
        passkeys: [passkey],
        rpId: 'inkweld.example',
      },
    },
  });

const meta: Meta<AccountSettingsComponent> = {
  title: 'Settings/Account',
  component: AccountSettingsComponent,
  decorators: [
    // The width it gets in the settings dialog
    componentWrapperDecorator(
      story => `<div style="max-width: 720px">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<AccountSettingsComponent>;

/** A private profile, signed in to with a password. */
export const Default: Story = {
  decorators: [onServer({ user: { authProvider: UserAuthProvider.Local } })],
};

/** A public profile can hide its sections one by one. */
export const PublicProfile: Story = {
  decorators: [
    onServer({
      user: {
        authProvider: UserAuthProvider.Localgithub,
        bio: 'Writes about lighthouses, ferries and the people who miss them. Two novels in a drawer, a third on the desk.',
        profileVisibility: ProfileVisibility.Public,
        activityVisibility: ProfileVisibility.Members,
        projectsVisibility: ProfileVisibility.Public,
      },
    }),
  ],
};

/** A server without passwords, and more stored than the account may keep. */
export const OverQuota: Story = {
  decorators: [
    onServer(
      {
        user: { authProvider: UserAuthProvider.Local },
        features: { passwordLoginEnabled: false },
      },
      512
    ),
  ],
};

/** In a browser profile there is only a name to change. */
export const Browser: Story = { decorators: [storyApp()] };

/** The tab on a phone. */
export const Phone: Story = {
  ...PublicProfile,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
