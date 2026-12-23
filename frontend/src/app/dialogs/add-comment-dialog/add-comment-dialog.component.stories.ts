import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import { AddCommentDialogComponent } from './add-comment-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Add Comment',
};

export default meta;
type Story = StoryObj;

const dialog = dialogStory(AddCommentDialogComponent, {
  width: '400px',
  autoFocus: 'first-tabbable',
});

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
