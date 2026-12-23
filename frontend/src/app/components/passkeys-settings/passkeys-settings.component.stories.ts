import type { Passkey, PasskeyListResponse } from '@inkweld/index';
import {
  BROWSER_SUPPORTS_WEBAUTHN,
  START_REGISTRATION,
} from '@services/auth/passkey.service';
import {
  applicationConfig,
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, userEvent } from 'storybook/test';

import { API_PENDING, apiError } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { PasskeysSettingsComponent } from './passkeys-settings.component';

const seconds = (date: string) => Date.parse(date) / 1000;

const passkeys: Passkey[] = [
  {
    id: 'pk-laptop',
    credentialId: 'Y3JlZC1sYXB0b3A',
    name: 'Writing laptop',
    deviceType: 'multiDevice',
    backedUp: true,
    createdAt: seconds('2025-09-14T10:00:00Z'),
    lastUsedAt: seconds('2026-03-02T08:30:00Z'),
  },
  {
    id: 'pk-key',
    credentialId: 'Y3JlZC1rZXk',
    name: null,
    deviceType: 'singleDevice',
    backedUp: false,
    createdAt: seconds('2025-11-20T18:45:00Z'),
    lastUsedAt: null,
  },
];

const list = (keys: Passkey[]): PasskeyListResponse => ({
  passkeys: keys,
  rpId: 'inkweld.example',
});

const withPasskeys = (answer: unknown) =>
  storyApp({
    mode: 'server',
    api: {
      'GET /api/v1/auth/passkeys': answer,
      'POST /api/v1/auth/passkeys/register/start': {},
    },
  });

const meta: Meta<PasskeysSettingsComponent> = {
  title: 'Settings/Passkeys',
  component: PasskeysSettingsComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 640px">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<PasskeysSettingsComponent>;

/** A passkey synced between devices, and a security key without a name. */
export const Default: Story = { decorators: [withPasskeys(list(passkeys))] };

/** Waiting for the browser's own passkey prompt. */
export const Adding: Story = {
  decorators: [
    withPasskeys(list(passkeys)),
    applicationConfig({
      providers: [
        {
          provide: START_REGISTRATION,
          useValue: () => new Promise<never>(() => undefined),
        },
      ],
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByTestId('add-passkey-button'));
    await expect(canvas.getByTestId('add-passkey-button')).toBeDisabled();
  },
};

/** No passkeys yet. */
export const Empty: Story = { decorators: [withPasskeys(list([]))] };

/** Waiting for the server. */
export const Loading: Story = { decorators: [withPasskeys(API_PENDING)] };

/** The list couldn't be loaded. */
export const LoadFailed: Story = {
  decorators: [withPasskeys(apiError(500, 'The database is not available'))],
};

/** A browser that doesn't have passkeys. */
export const Unsupported: Story = {
  decorators: [
    withPasskeys(list([])),
    applicationConfig({
      providers: [
        { provide: BROWSER_SUPPORTS_WEBAUTHN, useValue: () => false },
      ],
    }),
  ],
};

/** The list on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [
    withPasskeys(
      list([
        {
          ...passkeys[0],
          name: 'The old tablet I keep by the bed for ideas at night',
        },
        passkeys[1],
      ])
    ),
  ],
};
