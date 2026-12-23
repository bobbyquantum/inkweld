import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, fireEvent, screen, userEvent, waitFor } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  CreateSnapshotDialogComponent,
  type CreateSnapshotDialogData,
} from './create-snapshot-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Create Snapshot',
};

export default meta;
type Story = StoryObj;

const snapshot = (data?: CreateSnapshotDialogData) =>
  dialogStory(CreateSnapshotDialogComponent, {
    width: '500px',
    ...(data ? { data } : {}),
  });

/** For a document, whose length is shown. */
export const Document: Story = snapshot({ wordCount: 48213 });

/** For a template, which has no word count. */
export const Template: Story = snapshot();

/** A name longer than 100 characters is refused. */
export const NameTooLong: Story = {
  ...Document,
  play: async () => {
    const name = await screen.findByTestId('snapshot-name-input');
    await fireEvent.input(name, {
      target: {
        value:
          'Before I cut the whole second act and move the ferry crossing to the night after the funeral, just in case it turns out worse',
      },
    });
    await userEvent.click(name);
    await userEvent.tab();
    await waitFor(() =>
      expect(screen.getByTestId('create-snapshot-submit-btn')).toBeDisabled()
    );
  },
};
