import { signal } from '@angular/core';
import {
  applicationConfig,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import {
  type UpdateDownload,
  UpdateService,
} from '../../services/core/update.service';
import { UpdateCardComponent } from './update-card.component';

/** Updates come from a service worker, and stories run without one. */
const updates = (state: {
  download?: Omit<UpdateDownload, 'hash'>;
  readyVersion?: string | null;
}) =>
  applicationConfig({
    providers: [
      {
        provide: UpdateService,
        useValue: {
          download: signal(
            state.download ? { hash: 'new', ...state.download } : null
          ),
          ready: signal(
            state.readyVersion === undefined
              ? null
              : { hash: 'new', version: state.readyVersion, notes: null }
          ),
          showUpdate: () => undefined,
          dismissUpdate: () => undefined,
        },
      },
    ],
  });

const meta: Meta<UpdateCardComponent> = {
  title: 'Components/Update Card',
  component: UpdateCardComponent,
};

export default meta;
type Story = StoryObj<UpdateCardComponent>;

/** A new release, partly downloaded. */
export const Downloading: Story = {
  decorators: [updates({ download: { version: '1.2.0', progress: 45 } })],
};

/** A build without a newer version number, before its size is known. */
export const JustStarted: Story = {
  decorators: [updates({ download: { version: null, progress: null } })],
};

/** Downloaded. Update shows the release notes. */
export const Ready: Story = {
  decorators: [updates({ readyVersion: '1.2.0' })],
};

/** A build without a newer version number is ready. */
export const ReadyWithoutVersion: Story = {
  decorators: [updates({ readyVersion: null })],
};

export const ReadyOnPhone: Story = {
  decorators: [updates({ readyVersion: '1.0.0-rc.1' })],
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
