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
import { UpdateProgressComponent } from './update-progress.component';

/** Only a service worker starts a download, and stories run without one. */
const downloading = (download: Omit<UpdateDownload, 'hash'>) =>
  applicationConfig({
    providers: [
      {
        provide: UpdateService,
        useValue: { download: signal({ hash: 'new', ...download }) },
      },
    ],
  });

const meta: Meta<UpdateProgressComponent> = {
  title: 'Components/Update Progress',
  component: UpdateProgressComponent,
};

export default meta;
type Story = StoryObj<UpdateProgressComponent>;

/** A new release, partly downloaded. */
export const Downloading: Story = {
  decorators: [downloading({ version: '1.2.0', progress: 45 })],
};

/** A build without a newer version number, before its size is known. */
export const JustStarted: Story = {
  decorators: [downloading({ version: null, progress: null })],
};

export const Phone: Story = {
  decorators: [downloading({ version: '1.0.0-beta.13', progress: 45 })],
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
