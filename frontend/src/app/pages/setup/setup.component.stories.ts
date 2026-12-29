import { DestroyRef, inject, signal } from '@angular/core';
import { SystemFeaturesAppMode } from '@inkweld/index';
import {
  CloudSyncConnectService,
  type PendingCloudConnection,
} from '@services/cloud-sync/cloud-sync-connect.service';
import {
  setProfileUpgradeSource,
  takeProfileUpgradeSource,
} from '@services/core/profile-manager.service';
import { PwaInstallService } from '@services/core/pwa-install.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent, within } from 'storybook/test';

import { API_PENDING } from '../../../testing/stories/story-api';
import {
  storyApp,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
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
  connection: PendingCloudConnection,
  app: StoryAppOptions = { mode: 'none' }
): Pick<Story, 'decorators' | 'beforeEach'> => ({
  decorators: [
    storyApp({
      ...app,
      route: { queryParams: { cloud: connection.provider } },
    }),
  ],
  beforeEach: () => {
    sessionStorage.setItem(PENDING_CONNECTION_KEY, JSON.stringify(connection));
    return () => sessionStorage.removeItem(PENDING_CONNECTION_KEY);
  },
});

/** The same, to move the projects of a Browser profile ("Connect to sync"). */
const movingProjects = (
  setup?: () => void
): Pick<Story, 'decorators' | 'beforeEach'> =>
  signedInTo(CONNECTION, {
    setup: () => {
      const profile = inject(StorageContextService).getActiveConfig();
      setProfileUpgradeSource(profile?.id ?? '');
      inject(DestroyRef).onDestroy(() => void takeProfileUpgradeSource());
      setup?.();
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

/**
 * The first start of the app on an iPhone's home screen, which can't see what
 * Safari has stored.
 */
export const FirstStartOnIphone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [
    storyApp({
      mode: 'none',
      setup: () => {
        // How the app was opened depends on the device
        Object.defineProperty(inject(PwaInstallService), 'runsApart', {
          value: signal(true),
        });
      },
    }),
  ],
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

/** A username that would have to be encoded in every project address. */
export const BrowserProfileUsernameProblem: Story = {
  ...BrowserProfile,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.type(
      await canvas.findByTestId('local-username-input'),
      'Anna Lee'
    );
    await expect(canvas.getByTestId('username-problem')).toBeVisible();
    await expect(canvas.getByTestId('start-local-button')).toBeDisabled();
  },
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

/** The projects of a Browser profile are to move to a cloud account. */
export const ConnectToSync: Story = { ...movingProjects() };

/** The projects are being copied, which nothing should interrupt. */
export const ConnectToSyncCopying: Story = {
  ...movingProjects(() => {
    // Listing the author talks to the provider, so it is held here.
    inject(CloudSyncConnectService).registerAuthor = () =>
      new Promise(() => undefined);
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByTestId('finish-cloud-setup-button')
    );
    await expect(
      await canvas.findByText(/Copying your projects into Dropbox/)
    ).toBeVisible();
    await expect(canvas.queryByTestId('back-button')).toBeNull();
  },
};

/** This device has a profile of that author in that account already. */
export const ConnectToSyncRefused: Story = {
  ...movingProjects(() => {
    inject(StorageContextService).addCloudConfig({
      ...CONNECTION,
      userProfile: { name: 'Ada Quill', username: 'ada' },
    });
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId('cloud-refusal')).toHaveTextContent(
      'already has a Dropbox profile of the same author'
    );
    await expect(canvas.queryByTestId('finish-cloud-setup-button')).toBeNull();
  },
};

/** Its projects went to that account before, so the current ones come first. */
export const ConnectToSyncAgain: Story = {
  ...signedInTo(
    {
      ...CONNECTION,
      existingProfiles: [
        { name: 'Ada Quill', username: 'ada', slugs: ['the-salt-road'] },
      ],
    },
    {
      setup: () => {
        const storage = inject(StorageContextService);
        const browser = storage.getActiveConfig()?.id ?? '';
        const cloud = storage.addCloudConfig({
          ...CONNECTION,
          userProfile: { name: 'Ada Quill', username: 'ada' },
        });
        storage.recordMigration(browser, cloud.id, { projectCount: 1 });
        storage.removeConfig(cloud.id);
        setProfileUpgradeSource(browser);
        inject(DestroyRef).onDestroy(() => void takeProfileUpgradeSource());
      },
    }
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId('cloud-get-current')).toBeVisible();
    await expect(canvas.getByTestId('cloud-copy-again')).toBeVisible();
  },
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
