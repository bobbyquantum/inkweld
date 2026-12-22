import { type PasskeyRecoveryFinishResponse } from '@inkweld/index';
import {
  BROWSER_SUPPORTS_WEBAUTHN,
  START_REGISTRATION,
} from '@services/auth/passkey.service';
import {
  applicationConfig,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, userEvent, within } from 'storybook/test';

import { apiError } from '../../../testing/stories/story-api';
import {
  provideStoryApp,
  storyApp,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { RecoverPasskeyRedeemComponent } from './recover-passkey-redeem.component';

const START = 'POST /api/v1/auth/passkey-recovery/start';
const FINISH = 'POST /api/v1/auth/passkey-recovery/finish';

const ENROLLED: PasskeyRecoveryFinishResponse = {
  verified: true,
  passkey: {
    id: 'passkey-story',
    credentialId: 'credential-story',
    name: 'Recovery passkey',
    deviceType: 'multiDevice',
    backedUp: true,
    createdAt: Math.floor(Date.now() / 1000),
    lastUsedAt: null,
  },
};

/** The page opened from an email, in a browser with (or without) passkeys. */
const openedLink = (options: StoryAppOptions = {}, supported = true) =>
  applicationConfig({
    providers: [
      ...provideStoryApp({
        mode: 'server',
        user: null,
        route: { queryParams: { token: 'story-token' } },
        ...options,
      }),
      { provide: BROWSER_SUPPORTS_WEBAUTHN, useValue: () => supported },
      {
        // Stands in for the browser's own "create a passkey" prompt.
        provide: START_REGISTRATION,
        useValue: () => Promise.resolve({ id: 'credential-story' }),
      },
    ],
  });

async function createPasskey(canvasElement: HTMLElement): Promise<void> {
  await userEvent.click(
    await within(canvasElement).findByTestId('redeem-submit-button')
  );
}

const meta: Meta<RecoverPasskeyRedeemComponent> = {
  title: 'Pages/Recover Passkey Link',
  component: RecoverPasskeyRedeemComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<RecoverPasskeyRedeemComponent>;

/** Name the new passkey, then create it. */
export const Default: Story = { decorators: [openedLink()] };

/** The new passkey is ready to sign in with. */
export const Enrolled: Story = {
  decorators: [
    openedLink({
      api: {
        [START]: { challenge: 'story' },
        [FINISH]: ENROLLED,
      },
    }),
  ],
  play: async ({ canvasElement }) => {
    await createPasskey(canvasElement);
    await expect(
      await within(canvasElement).findByTestId('redeem-success')
    ).toBeVisible();
  },
};

/** The link was already used, or is too old. */
export const Expired: Story = {
  decorators: [
    openedLink({
      api: { [START]: apiError(400, 'Invalid or expired recovery link') },
    }),
  ],
  play: async ({ canvasElement }) => {
    await createPasskey(canvasElement);
    await expect(
      await within(canvasElement).findByTestId('redeem-error')
    ).toBeVisible();
  },
};

/** The browser can't create passkeys. */
export const Unsupported: Story = { decorators: [openedLink({}, false)] };

/** The address has lost its token, as when a mail app cuts the link short. */
export const BrokenLink: Story = {
  decorators: [storyApp({ mode: 'server', user: null })],
};
