import { inject } from '@angular/core';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { syncFailure } from '../../services/cloud-sync/testing/sync-failure';
import { UserMenuComponent } from './user-menu.component';

type Story = StoryObj<UserMenuComponent>;

const open: Story['play'] = async ({ canvas }) => {
  await userEvent.click(await canvas.findByTestId('user-menu-button'));
  await waitFor(() => expect(screen.getByRole('menu')).toBeVisible());
};

const addProfiles = () => {
  const storage = inject(StorageContextService);
  storage.addServerConfig('https://write.example.org', 'Writing group', {
    name: 'Ada Quill',
    username: 'ada.quill',
  });
  storage.addServerConfig('https://inkweld.a-rather-long-host-name.example');
  storage.addCloudConfig({
    provider: 'dropbox',
    accountId: 'quill',
    accountLabel: 'imogen.hale.writes@example.com',
    userProfile: { name: 'Imogen Hale', username: 'imogen' },
  });
};

const refuseFiles = () => {
  const cloudSync = inject(CloudSyncEngineService);
  cloudSync.status.set('error');
  cloudSync.failures.set(
    new Map([
      [
        'ada/salt-roads',
        [syncFailure('file', { name: 'map.png' }), syncFailure('cover')],
      ],
    ])
  );
  cloudSync.lastError.set(
    'Salt Roads: a-map-of-the-whole-coast-and-its-harbours.png, cover. Your cloud storage is full.'
  );
};

const meta: Meta<UserMenuComponent> = {
  title: 'Components/User Menu',
  component: UserMenuComponent,
  args: { tutorialTour: 'home' },
};

export default meta;

/** The menu of a profile that lives in this browser. */
export const Browser: Story = { decorators: [storyApp()], play: open };

/** An administrator on a server, with unread messages. */
export const ServerAdmin: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: { isAdmin: true },
      api: { 'GET /api/v1/announcements/unread-count': { count: 3 } },
    }),
  ],
  play: open,
};

/** A profile in cloud storage that has to be connected again. */
export const Cloud: Story = {
  decorators: [storyApp({ mode: 'cloud' })],
  play: open,
};

/** Cloud Sync works, but the storage refused some files. */
export const CloudIncomplete: Story = {
  decorators: [storyApp({ mode: 'cloud', setup: refuseFiles })],
  play: open,
};

/** Switching between profiles on this device. */
export const ProfileSwitcher: Story = {
  decorators: [storyApp({ setup: addProfiles })],
  play: async context => {
    await open(context);
    // The menu takes no clicks until it has finished opening.
    await waitFor(() =>
      userEvent.click(screen.getByTestId('switch-server-button'))
    );
    await waitFor(() =>
      expect(screen.getByTestId('profile-switcher')).toBeVisible()
    );
  },
};
