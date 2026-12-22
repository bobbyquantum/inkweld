import { inject } from '@angular/core';
import { AuthTokenService } from '@services/auth/auth-token.service';
import { StorageContextService } from '@services/core/storage-context.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { storyApp } from '../../../../../testing/stories/story-app';
import { ConnectionSettingsComponent } from './connection-settings.component';

const meta: Meta<ConnectionSettingsComponent> = {
  title: 'Settings/Connection',
  component: ConnectionSettingsComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 720px">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<ConnectionSettingsComponent>;

/** The profile in this browser, and no other. */
export const Default: Story = { decorators: [storyApp()] };

/** Signed in to a server, with more profiles to switch to. */
export const Server: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      setup: () => {
        const storage = inject(StorageContextService);
        const active = storage.getActiveConfig();
        if (active) {
          inject(AuthTokenService).setTokenForConfig(active.id, 'story-token');
        }
        storage.addServerConfig('https://archive.example', 'Old drafts', {
          name: 'Ada Quill',
          username: 'ada',
        });
        storage.addCloudConfig({
          provider: 'dropbox',
          accountId: 'story-dropbox',
          accountLabel: 'ada.quill@inkweld.example',
          userProfile: { name: 'Ada Quill', username: 'ada' },
        });
      },
    }),
  ],
};

/** Cloud storage that has to be connected again. */
export const CloudDisconnected: Story = {
  decorators: [storyApp({ mode: 'cloud' })],
};
