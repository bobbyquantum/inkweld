import { SystemFeaturesAppMode } from '@inkweld/index';
import { type PendingCloudConnection } from '@services/cloud-sync/cloud-sync-connect.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent, within } from 'storybook/test';

import { API_PENDING } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { SetupComponent } from './setup.component';

const FEATURES = 'GET /api/v1/config/features';

/** Where CloudSyncConnectService leaves an account that just signed in. */
const PENDING_CONNECTION_KEY = 'inkweld-cloud-sync-pending-connection';

const CONNECTION: PendingCloudConnection = {
  provider: 'dropbox',
  accountId: 'story-account',
  accountLabel: 'ada@inkweld.example',
  suggestedName: 'Ada Quill',
  suggestedUsername: 'ada',
};

/** Come back from the provider with `connection` signed in. */
const signedInTo = (
  connection: PendingCloudConnection
): Pick<Story, 'decorators' | 'beforeEach'> => ({
  decorators: [
    storyApp({
      mode: 'none',
      route: { queryParams: { cloud: connection.provider } },
    }),
  ],
  beforeEach: () => {
    sessionStorage.setItem(PENDING_CONNECTION_KEY, JSON.stringify(connection));
    return () => sessionStorage.removeItem(PENDING_CONNECTION_KEY);
  },
});

const meta: Meta<SetupComponent> = {
  title: 'Pages/Setup',
  component: SetupComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<SetupComponent>;

/** The first visit: where should your writing live? */
export const FirstVisit: Story = {
  decorators: [storyApp({ mode: 'none' })],
};

/** The three choices stacked on a phone. */
export const FirstVisitPhone: Story = {
  ...FirstVisit,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** Someone who already has a profile adds another, and can go back. */
export const AddProfile: Story = {
  decorators: [storyApp()],
};

/** Adding a profile where the server allows only its own accounts. */
export const ServerOnly: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      features: {
        appMode: SystemFeaturesAppMode.Online,
        defaultServerName: 'https://write.lamplight.example',
      },
    }),
  ],
};

/** Naming a profile that stays in this browser. */
export const BrowserProfile: Story = {
  decorators: [
    storyApp({ mode: 'none', route: { queryParams: { mode: 'local' } } }),
  ],
};

/** The address of the server to connect to. */
export const Server: Story = {
  decorators: [
    storyApp({ mode: 'none', route: { queryParams: { mode: 'server' } } }),
  ],
};

/** Which cloud storage to use. */
export const CloudProviders: Story = {
  decorators: [
    storyApp({ mode: 'none', route: { queryParams: { mode: 'cloud' } } }),
  ],
};

/** Nextcloud asks for an address and an app password instead of a redirect. */
export const Nextcloud: Story = {
  decorators: [
    storyApp({
      mode: 'none',
      route: { queryParams: { mode: 'cloud', provider: 'nextcloud' } },
    }),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const connect = await canvas.findByTestId('connect-nextcloud-button');
    await expect(connect).toBeDisabled();
    await userEvent.type(
      canvas.getByTestId('nextcloud-url-input'),
      'https://cloud.lamplight.example'
    );
  },
};

/** A cloud account that has never been used with Inkweld. */
export const CloudNewAccount: Story = { ...signedInTo(CONNECTION) };

/** A cloud account that already holds two authors. */
export const CloudChooseProfile: Story = {
  ...signedInTo({
    ...CONNECTION,
    existingProfiles: [
      {
        name: 'Ada Quill',
        username: 'ada',
        slugs: ['the-salt-road', 'harbour-notes', 'worldbook'],
      },
      { name: 'A. Q. Thorne', username: 'thorne', slugs: ['night-ferry'] },
    ],
  }),
};

/** Waiting to hear which kinds of profile the server allows. */
export const Loading: Story = {
  decorators: [
    storyApp({
      mode: 'none',
      api: { [FEATURES]: API_PENDING },
    }),
  ],
};
