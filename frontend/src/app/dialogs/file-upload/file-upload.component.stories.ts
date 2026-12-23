import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import { FileUploadComponent } from './file-upload.component';

const meta: Meta = {
  title: 'Dialogs/File Upload',
};

export default meta;
type Story = StoryObj;

const dialog = dialogStory(FileUploadComponent, {
  width: '500px',
  disableClose: true,
});

/** Waiting for a file to be dropped or chosen. */
export const Empty: Story = dialog;

/** A chosen file, with its size. */
export const FileChosen: Story = {
  ...dialog,
  play: async () => {
    await screen.findByText('Drop a file here or click to select');
    const input = screen
      .getAllByLabelText('Select a file to upload')
      .find(element => element instanceof HTMLInputElement);
    await expect(input).toBeDefined();
    if (!input) return;
    await userEvent.upload(
      input,
      new File(
        [new Uint8Array(2_400_000)],
        'Lantern Reach - hand-drawn map of the river and both landings.png',
        { type: 'image/png' }
      )
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled()
    );
  },
};
