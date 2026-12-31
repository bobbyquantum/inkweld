import { inject } from '@angular/core';
import { LocalSnapshotService } from '@services/local/local-snapshot.service';
import { UnifiedSnapshotService } from '@services/project/unified-snapshot.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  SnapshotsDialogComponent,
  type SnapshotsDialogData,
} from './snapshots-dialog.component';

const DOCUMENT_ID = `${STORY_USER.username}:${STORY_PROJECT_SLUG}:doc-chapter-2`;

const meta: Meta = {
  title: 'Dialogs/Snapshots',
};

export default meta;
type Story = StoryObj;

/** The dialog as the document's menu opens it. */
function snapshotsDialog(app: StoryAppOptions): Story {
  const data: SnapshotsDialogData = {
    documentId: DOCUMENT_ID,
    currentWordCount: 2418,
  };
  return dialogStory(
    SnapshotsDialogComponent,
    {
      data,
      width: '550px',
      autoFocus: false,
    },
    app
  );
}

/** Three versions of a chapter, made on different days. */
async function addSnapshots(): Promise<void> {
  const snapshots = inject(LocalSnapshotService);
  const versions = [
    {
      name: 'First draft',
      wordCount: 1184,
      createdAt: '2026-01-12T21:40:00Z',
    },
    {
      name: 'Before moving the storm to the opening',
      description:
        'Mara still arrives by train in this one. Keep it in case the ferry scene does not work out.',
      wordCount: 1973,
      createdAt: '2026-02-03T08:15:00Z',
    },
    {
      name: 'Sent to the reading group',
      description: 'With line edits up to the second scene break',
      wordCount: 2402,
      createdAt: '2026-02-20T17:05:00Z',
    },
  ];
  for (const version of versions) {
    await snapshots.importSnapshot(
      `${STORY_USER.username}/${STORY_PROJECT_SLUG}`,
      { documentId: DOCUMENT_ID, ...version }
    );
  }
}

/** Saved versions of a chapter, newest first. */
export const Default: Story = snapshotsDialog({
  project: 'novel-demo',
  setup: addSnapshots,
});

/** What can be done with a snapshot. */
export const Actions: Story = {
  ...Default,
  play: async () => {
    const [menu] = await screen.findAllByTestId(/^snapshot-menu-/);
    await userEvent.click(menu);
    await expect(
      await screen.findByRole('menuitem', { name: /restore/i })
    ).toBeInTheDocument();
  },
};

/** A document without snapshots. */
export const Empty: Story = snapshotsDialog({ project: 'novel-empty' });

/** The snapshots couldn't be read. */
export const LoadFailed: Story = snapshotsDialog({});

/** The list while the server doesn't say which snapshots it has. */
export const ServerListMissing: Story = snapshotsDialog({
  project: 'novel-demo',
  setup: () => {
    const service = inject(UnifiedSnapshotService);
    const list = service.listSnapshots.bind(service);
    service.listSnapshots = async id => ({
      ...(await list(id)),
      isComplete: false,
    });
    return addSnapshots();
  },
});

/** The list on a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
