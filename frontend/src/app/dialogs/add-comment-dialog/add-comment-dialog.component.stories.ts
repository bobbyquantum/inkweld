import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  AddCommentDialogComponent,
  type AddCommentDialogData,
} from './add-comment-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Add Comment',
};

export default meta;
type Story = StoryObj;

const dialogThat = (add: AddCommentDialogData['add']) =>
  dialogStory(AddCommentDialogComponent, {
    width: '400px',
    autoFocus: 'first-tabbable',
    data: { add },
  });
const dialog = dialogThat(() => Promise.resolve('added'));

/** Writes a comment and presses the button. */
async function sendComment(): Promise<void> {
  await userEvent.type(
    await screen.findByTestId('comment-text-input'),
    'Which harbour?',
    { delay: null }
  );
  const button = await screen.findByTestId('submit-comment-btn');
  await waitFor(() => expect(button).toBeEnabled());
  button.click();
}

/** Opened on selected text. Nothing can be posted until something is typed. */
export const Empty: Story = {
  ...dialog,
  play: async () => {
    await waitFor(() =>
      expect(screen.getByTestId('submit-comment-btn')).toBeDisabled()
    );
  },
};

/** The field grows with a longer comment, and Comment can be pressed. */
export const LongComment: Story = {
  ...dialog,
  play: async () => {
    await userEvent.type(
      await screen.findByTestId('comment-text-input'),
      'Ada can’t know about the lantern yet. She only finds it in chapter three, ' +
        'so either move the discovery up or have Tomas mention it on the ferry. ' +
        'I like the second option, because it gives him something to hide.',
      { delay: null }
    );
    await waitFor(() =>
      expect(screen.getByTestId('submit-comment-btn')).toBeEnabled()
    );
  },
};

/** The server takes its time. */
export const Sending: Story = {
  ...dialogThat(() => new Promise(() => undefined)),
  play: async () => {
    await sendComment();
    await screen.findByRole('progressbar', { name: 'Sending the comment' });
  },
};

/** The server can't be reached. What was written stays for another try. */
export const NotSent: Story = {
  ...dialogThat(() => Promise.resolve('failed')),
  play: async () => {
    await sendComment();
    await expect(await screen.findByRole('alert')).toHaveTextContent(
      'The comment could not be sent.'
    );
    await expect(screen.getByTestId('comment-text-input')).toHaveValue(
      'Which harbour?'
    );
  },
};

/** Someone else has deleted the words that the comment was about. */
export const WordsGone: Story = {
  ...dialogThat(() => Promise.resolve('gone')),
  play: async () => {
    await sendComment();
    await expect(await screen.findByRole('alert')).toHaveTextContent(
      'The words you selected were deleted in the meantime.'
    );
  },
};
