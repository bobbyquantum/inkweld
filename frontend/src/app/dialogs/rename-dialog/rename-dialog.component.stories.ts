import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import { RenameDialogComponent } from './rename-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Rename',
};

export default meta;
type Story = StoryObj;

/** The field starts with the current name selected, ready to type over. */
export const Default: Story = {
  ...dialogStory(RenameDialogComponent, {
    data: { currentName: 'Chapter 1' },
  }),
  play: async () => {
    const input = await screen.findByRole('textbox');
    await expect(input).toHaveValue('Chapter 1');
    await userEvent.clear(input);
  },
};
