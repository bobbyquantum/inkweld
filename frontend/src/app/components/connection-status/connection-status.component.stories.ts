import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { DocumentSyncState } from '../../models/document-sync-state';
import type { MediaSyncState } from '../../services/local/media-sync.service';
import { ConnectionStatusComponent } from './connection-status.component';

const media: MediaSyncState = {
  isSyncing: false,
  lastChecked: '2026-03-02T09:00:00Z',
  needsDownload: 0,
  needsUpload: 0,
  items: [],
  downloadProgress: 0,
};

const meta: Meta<ConnectionStatusComponent> = {
  title: 'Components/Connection Status',
  component: ConnectionStatusComponent,
  tags: ['autodocs'],
  decorators: [
    // The width of the project sidebar
    componentWrapperDecorator(
      story => `<div style="width: 280px">${story}</div>`
    ),
  ],
  argTypes: {
    syncState: { control: 'select', options: Object.values(DocumentSyncState) },
    lastError: { control: 'text' },
  },
  args: {
    syncState: DocumentSyncState.Synced,
    mediaSyncState: null,
    showMediaStatus: false,
    collapsed: false,
    strap: false,
    lastError: null,
    incomplete: false,
    isLocalMode: false,
    overQuota: false,
  },
};

export default meta;
type Story = StoryObj<ConnectionStatusComponent>;

/** Connected, with every image and file synced too. */
export const Connected: Story = {
  args: { showMediaStatus: true, mediaSyncState: media },
};

/** Connected, while images are still downloading. */
export const DownloadingMedia: Story = {
  args: {
    showMediaStatus: true,
    mediaSyncState: {
      ...media,
      isSyncing: true,
      needsDownload: 12,
      downloadProgress: 40,
    },
  },
};

/** Offline, with a button to try again and files waiting to upload. */
export const Offline: Story = {
  args: {
    syncState: DocumentSyncState.Local,
    lastError: 'The server did not answer',
    showMediaStatus: true,
    mediaSyncState: { ...media, needsUpload: 3 },
  },
};

/** Reconnecting looks like being offline, with the retry button spinning. */
export const Reconnecting: Story = {
  args: { syncState: DocumentSyncState.Syncing },
};

/** The connection was refused for good. */
export const ConnectionFailed: Story = {
  args: {
    syncState: DocumentSyncState.Unavailable,
    lastError: 'You no longer have access to this project',
  },
};

/** A browser-only profile has nothing to connect to. */
export const BrowserOnly: Story = { args: { isLocalMode: true } };

/** The strip at the foot of the project sidebar, shown only when offline. */
export const SidebarStrip: Story = {
  args: { strap: true, syncState: DocumentSyncState.Local },
};

/**
 * The strip when Cloud Sync works but the storage refused some files. The
 * tooltip names them.
 */
export const SidebarStripIncomplete: Story = {
  args: {
    strap: true,
    syncState: DocumentSyncState.Local,
    incomplete: true,
    lastError:
      'Salt Roads: map-of-the-coast.png. The file is too large for your cloud storage.',
  },
};

/** The strip when storage is full too, so uploads will wait. */
export const SidebarStripStorageFull: Story = {
  args: {
    strap: true,
    syncState: DocumentSyncState.Local,
    overQuota: true,
  },
};

/** Just the icon, for the collapsed sidebar. */
export const Collapsed: Story = {
  args: { collapsed: true, syncState: DocumentSyncState.Unavailable },
};
