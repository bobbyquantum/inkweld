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

const removeProfile: ConfirmationDialogData = {
  title: 'Remove Lantern Reach Writers?',
  message:
    'The projects stay on the server; only the cached copy and login on this device are removed.',
  confirmText: 'Remove profile',
  details: ['14 database(s), 23 stored setting(s) on this device'],
};

/** With a list of what is affected. */
export const WithDetails: Story = confirm(removeProfile);

/** Work that has to be done first shows its steps in place of the question. */
export const Checking: Story = {
  ...confirm({
    ...removeProfile,
    check: onProgress => {
      onProgress('The Hollow Crown: Sending chapters and entries: 3 of 12');
      return new Promise(() => {});
    },
  }),
  play: async () => {
    await screen.findByTestId('confirmation-dialog-checking');
    await expect(screen.getByTestId('confirm-delete-button')).toBeDisabled();
    await expect(screen.getByTestId('cancel-dialog-button')).toBeEnabled();
  },
};

/** What that work found out can change the question. */
export const CheckFoundUnsentWriting: Story = {
  ...confirm({
    ...removeProfile,
    check: () =>
      Promise.resolve({
        message:
          'What is listed here exists only on this device, and will be deleted for good. Export anything you want to keep first.',
        details: [
          'The Hollow Crown: Chapter Five, Mira Voss',
          'Notes for Spring: the whole project',
        ],
        requireConfirmationText: 'DELETE',
      }),
  }),
  play: async () => {
    await screen.findByTestId('confirm-dialog-input');
    await expect(screen.getByTestId('confirm-delete-button')).toBeDisabled();
  },
};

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
