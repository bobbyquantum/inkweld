import { CloudSyncConnectService } from '@services/cloud-sync/cloud-sync-connect.service';
import {
  applicationConfig,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { provideStoryApp, storyApp } from '../../../testing/stories/story-app';
import { CloudSyncCallbackComponent } from './cloud-sync-callback.component';

const meta: Meta<CloudSyncCallbackComponent> = {
  title: 'Pages/Cloud Sync Callback',
  component: CloudSyncCallbackComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<CloudSyncCallbackComponent>;

/** Finishing the sign-in after coming back from the provider. */
export const Connecting: Story = {
  decorators: [
    applicationConfig({
      providers: [
        ...provideStoryApp({
          mode: 'none',
          route: {
            params: { provider: 'dropbox' },
            queryParams: { code: 'story-code', state: 'story-state' },
          },
        }),
        {
          // The exchange talks to the provider, so it is held here.
          provide: CloudSyncConnectService,
          useValue: {
            completeAuthorization: () => new Promise<never>(() => undefined),
          } satisfies Pick<CloudSyncConnectService, 'completeAuthorization'>,
        },
      ],
    }),
  ],
};

/** The person pressed Cancel on the provider's page. */
export const Cancelled: Story = {
  decorators: [
    storyApp({
      mode: 'none',
      route: {
        params: { provider: 'onedrive' },
        queryParams: { error: 'access_denied' },
      },
    }),
  ],
};

/** The link was opened again after the sign-in it belonged to had ended. */
export const Expired: Story = {
  decorators: [
    storyApp({
      mode: 'none',
      route: {
        params: { provider: 'dropbox' },
        queryParams: { code: 'story-code', state: 'story-state' },
      },
    }),
  ],
};

/** An address naming a provider the app doesn't know. */
export const UnknownProvider: Story = {
  decorators: [
    storyApp({ mode: 'none', route: { params: { provider: 'floppy-disk' } } }),
  ],
};
