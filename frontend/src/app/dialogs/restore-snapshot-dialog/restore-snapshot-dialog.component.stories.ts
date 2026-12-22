import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  RestoreSnapshotDialogComponent,
  type RestoreSnapshotDialogData,
} from './restore-snapshot-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Restore Snapshot',
};

export default meta;
type Story = StoryObj;

/** The dialog as the snapshots dialog opens it. */
const restoreDialog = (data: RestoreSnapshotDialogData): Story =>
  dialogStory(RestoreSnapshotDialogComponent, { width: '600px', data });

const snapshot: RestoreSnapshotDialogData['snapshot'] = {
  id: 'snapshot-1',
  documentId: 'ada:story-project:doc-chapter-2',
  name: 'Before the rewrite',
  description:
    'The version where Tomas still tells the truth at the landing. Keep it in case the lie does not hold up.',
  wordCount: 2140,
  createdAt: '2026-03-14T09:30:00.000Z',
  isLocal: true,
  isSynced: false,
};

/** What the snapshot holds, next to what it would replace. */
export const Default: Story = restoreDialog({
  snapshot,
  currentWordCount: 1896,
});

/** An automatic snapshot has only a name and a date. */
export const NameOnly: Story = restoreDialog({
  snapshot: {
    ...snapshot,
    name: 'Auto-save',
    description: undefined,
    wordCount: undefined,
  },
});

/** The full details on a phone. */
export const Phone: Story = {
  ...restoreDialog({ snapshot, currentWordCount: 1896 }),
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
