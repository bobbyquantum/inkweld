import { signal } from '@angular/core';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { UnsentEditsService } from '@services/sync/unsent-edits.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { applicationConfig } from '@storybook/angular-vite';
import { expect, screen, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { DocumentSyncState } from '../../models/document-sync-state';
import { NotSavedBarComponent } from './not-saved-bar.component';

/** What the browser does with the open project. The bar comes after 2 s. */
const storage = (state: {
  isRefusing?: boolean;
  isRemoved?: boolean;
  /** Chapters whose changes the server refuses from a viewer */
  refused?: string[];
}) =>
  applicationConfig({
    providers: [
      {
        provide: DocumentStorageService,
        useValue: {
          isRefusing: signal(!!state.isRefusing),
          holdsUnsentText: signal(false),
          isRemoved: () => !!state.isRemoved,
        },
      },
      {
        provide: ProjectStateService,
        useValue: {
          openProjectKey: signal('alice/novel'),
          getSyncState: signal(
            state.refused ? DocumentSyncState.Synced : DocumentSyncState.Local
          ),
        },
      },
      {
        provide: UnsentEditsService,
        useValue: {
          refused: signal(
            (state.refused ?? []).map(name => ({ documentId: name, name }))
          ),
          discardRefused: () => Promise.resolve(false),
        },
      },
    ],
  });

const meta: Meta<NotSavedBarComponent> = {
  title: 'Components/Not Saved Bar',
  component: NotSavedBarComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<NotSavedBarComponent>;

/** The disk is full, and this page has the only copy of what is written. */
export const DiskFull: Story = {
  decorators: [storyApp(), storage({ isRefusing: true })],
};

/** Its three lines have to fit into the height of the bar. */
export const Phone: Story = {
  ...DiskFull,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};

/** With a server it only matters while that can't be reached. */
export const OfflineWithServer: Story = {
  decorators: [storyApp({ mode: 'server' }), storage({ isRefusing: true })],
};

/** Another window deleted, renamed or cleared the project. */
export const ProjectRemoved: Story = {
  decorators: [storyApp(), storage({ isRemoved: true })],
};

/** The user wrote offline, and may only view the project by now. */
export const MadeAViewer: Story = {
  decorators: [
    storyApp({ mode: 'server' }),
    storage({ refused: ['Chapter One', 'Mira Vance'] }),
  ],
  play: async ({ canvas, userEvent }) => {
    // The bar comes after two seconds
    const details = await canvas.findByTestId(
      'not-saved-details',
      {},
      { timeout: 5_000 }
    );
    await userEvent.click(details);
    const dialog = await screen.findByTestId('confirmation-dialog');
    await waitFor(() => expect(dialog).toHaveTextContent('Mira Vance'));
  },
};
