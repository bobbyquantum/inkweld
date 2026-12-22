import {
  OAuthService,
  type PasskeyListResponse,
  type PublicOAuthSession,
} from '@inkweld/index';
import {
  applicationConfig,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { of } from 'rxjs';

import { API_PENDING } from '../../../testing/stories/story-api';
import {
  provideStoryApp,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { AccountSettingsComponent } from './account-settings.component';

const DAY = 24 * 60 * 60 * 1000;

/** Passkey times are in seconds; session times are in milliseconds. */
const daysAgoInSeconds = (days: number): number =>
  Math.floor((Date.now() - days * DAY) / 1000);

const PASSKEYS: PasskeyListResponse = {
  rpId: 'inkweld.example',
  passkeys: [
    {
      id: 'passkey-laptop',
      credentialId: 'credential-laptop',
      name: 'Writing desk laptop',
      deviceType: 'multiDevice',
      backedUp: true,
      createdAt: daysAgoInSeconds(200),
      lastUsedAt: daysAgoInSeconds(1),
    },
    {
      id: 'passkey-phone',
      credentialId: 'credential-phone',
      name: 'Phone',
      deviceType: 'singleDevice',
      backedUp: false,
      createdAt: daysAgoInSeconds(40),
      lastUsedAt: null,
    },
  ],
};

const SESSIONS: PublicOAuthSession[] = [
  {
    id: 'session-companion',
    client: { id: 'companion', name: 'Manuscript Companion', logoUri: null },
    createdAt: Date.now() - 30 * DAY,
    lastUsedAt: Date.now() - 2 * DAY,
    projectCount: 2,
  },
  {
    id: 'session-backup',
    client: { id: 'backup', name: 'Nightly Backup', logoUri: null },
    createdAt: Date.now() - 90 * DAY,
    lastUsedAt: null,
    projectCount: 0,
    accessAllProjects: true,
  },
];

/** The sessions endpoint is outside `/api/`, so the story answers it here. */
const accountPage = (
  sessions: PublicOAuthSession[],
  options: StoryAppOptions
) =>
  applicationConfig({
    providers: [
      ...provideStoryApp({ mode: 'server', ...options }),
      {
        provide: OAuthService,
        useValue: { listOAuthSessions: () => of(sessions) },
      },
    ],
  });

const meta: Meta<AccountSettingsComponent> = {
  title: 'Pages/Account Settings',
  component: AccountSettingsComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<AccountSettingsComponent>;

/** Two connected apps and two passkeys. */
export const Default: Story = {
  decorators: [
    accountPage(SESSIONS, {
      api: { 'GET /api/v1/auth/passkeys': PASSKEYS },
    }),
  ],
};

/** Nothing connected and no passkey yet. */
export const Empty: Story = {
  decorators: [
    accountPage([], {
      api: {
        'GET /api/v1/auth/passkeys': { rpId: 'inkweld.example', passkeys: [] },
      },
    }),
  ],
};

/** A server without passkeys shows only the connected apps. */
export const PasskeysOff: Story = {
  decorators: [
    accountPage(SESSIONS, {
      features: { passkeysEnabled: false },
      api: { 'GET /api/v1/auth/passkeys': API_PENDING },
    }),
  ],
};

/** Both lists on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [
    accountPage(SESSIONS, {
      api: { 'GET /api/v1/auth/passkeys': PASSKEYS },
    }),
  ],
};
