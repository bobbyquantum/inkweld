import { inject } from '@angular/core';
import { AuthTokenService } from '@services/auth/auth-token.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { apiError } from '../../../testing/stories/story-api';
import {
  storyApp,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  ProfileManagerDialogComponent,
  type ProfileManagerDialogData,
} from './profile-manager-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Profile Manager',
};

export default meta;
type Story = StoryObj;

/** The dialog as the user menu opens it. */
function profileManager(
  data: ProfileManagerDialogData = {},
  app: StoryAppOptions = {}
): Story {
  const story = dialogStory(ProfileManagerDialogComponent, {
    data,
    width: '500px',
    maxWidth: '95vw',
    maxHeight: '90vh',
    disableClose: false,
  });
  return {
    ...story,
    decorators: [story.decorators ?? [], storyApp(app)].flat(),
  };
}

/** Three more profiles, next to the one that is open. */
function addProfiles(): void {
  const storage = inject(StorageContextService);
  const signedIn = storage.addServerConfig(
    'https://writers.example',
    'The Tuesday writing group',
    { name: 'Ada Quill', username: 'adaquill' }
  );
  inject(AuthTokenService).setTokenForConfig(signedIn.id, 'story-token');
  storage.addServerConfig('https://archive.example', undefined, {
    name: 'Ada Quill',
    username: 'ada',
  });
  storage.addCloudConfig({
    provider: 'dropbox',
    accountId: 'story-dropbox',
    accountLabel: 'ada.quill@inkweld.example',
    userProfile: { name: 'Ada Quill', username: 'ada' },
  });
}

/** Profiles of every kind: two of them need signing in to again. */
export const Default: Story = profileManager({}, { setup: addProfiles });

/** Only the profile in this browser. */
export const OneProfile: Story = profileManager();

/** What the profiles keep on this device. */
export const Storage: Story = {
  ...profileManager(),
  play: async () => {
    await userEvent.click(await screen.findByTestId('toggle-storage-button'));
    await expect(
      await screen.findByTestId('reset-device-button')
    ).toBeInTheDocument();
  },
};

/** Moving a browser profile to cloud storage or to a server. */
export const Upgrade: Story = profileManager({ view: 'upgrade' });

/** The address of a server, with projects here that could move to it. */
export const AddServer: Story = profileManager(
  { view: 'add-server', serverUrl: 'https://writers.example' },
  { project: 'novel-demo' }
);

/** Something else answers at that address. */
export const ServerNotFound: Story = {
  ...profileManager(
    { view: 'add-server', serverUrl: 'https://blog.example' },
    { api: { 'GET /api/v1/health': apiError(404) } }
  ),
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: /test/i }));
  },
};

/** An account on the new server. */
export const SignIn: Story = {
  ...profileManager({
    view: 'add-server',
    serverUrl: 'https://writers.example',
  }),
  play: async () => {
    await userEvent.click(await screen.findByTestId('connect-server-button'));
  },
};

/** The list on a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
