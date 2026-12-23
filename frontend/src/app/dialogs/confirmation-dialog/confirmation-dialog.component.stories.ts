import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  ConfirmationDialogComponent,
  type ConfirmationDialogData,
} from './confirmation-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Confirmation',
};

export default meta;
type Story = StoryObj;

const confirm = (data: ConfirmationDialogData) =>
  dialogStory(ConfirmationDialogComponent, { data, disableClose: true });

/** A question with two answers. */
export const Default: Story = confirm({
  title: 'Revert to shared schema?',
  message:
    "This element's schema changes will be discarded and it will follow the shared project schema again. Field values are kept, but fields that only exist in your custom schema will no longer be shown.",
  confirmText: 'Revert',
});

/** With a list of what is affected. */
export const WithDetails: Story = confirm({
  title: 'Remove Lantern Reach Writers?',
  message:
    'The projects stay on the server; only the cached copy and login on this device are removed.',
  confirmText: 'Remove profile',
  details: ['14 database(s), 23 stored setting(s) on this device'],
});

const deleteAccount = confirm({
  title: 'Delete your account?',
  message:
    'Your account and everything listed will be permanently deleted from inkweld.example. Type your username "ada" to confirm.',
  confirmText: 'Delete my account',
  requireConfirmationText: 'ada',
});

/** For what can't be undone, a word has to be typed first. */
export const TypeToConfirm: Story = {
  ...deleteAccount,
  play: async () => {
    await waitFor(() =>
      expect(screen.getByTestId('confirm-delete-button')).toBeDisabled()
    );
  },
};

/** Once the word matches, the answer can be given. */
export const TypedToConfirm: Story = {
  ...deleteAccount,
  play: async () => {
    await userEvent.type(
      await screen.findByTestId('confirm-dialog-input'),
      'ada'
    );
    await waitFor(() =>
      expect(screen.getByTestId('confirm-delete-button')).toBeEnabled()
    );
  },
};
