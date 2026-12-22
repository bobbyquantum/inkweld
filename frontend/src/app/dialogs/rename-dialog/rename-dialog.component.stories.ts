import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  RenameDialogComponent,
  type RenameDialogData,
} from './rename-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Rename',
};

export default meta;
type Story = StoryObj;

/** The dialog as `DialogGatewayService.openRenameDialog` opens it. */
const renameDialog = (data: RenameDialogData): Story =>
  dialogStory(RenameDialogComponent, {
    data,
    disableClose: true,
    width: '400px',
  });

/** The field starts with the current name. */
export const Default: Story = {
  ...renameDialog({ currentName: 'Chapter 1' }),
  play: async () => {
    await expect(await screen.findByRole('textbox')).toHaveValue('Chapter 1');
  },
};

/** The caller can say what is being renamed. */
export const CustomTitle: Story = renameDialog({
  currentName: 'Main events',
  title: 'Rename track',
});

/** A name longer than the field scrolls inside it. */
export const LongName: Story = renameDialog({
  currentName:
    'The Cartographer of Unremembered Coastlines and Other Improbable Voyages',
});

/** With the name cleared, it can't be saved. */
export const EmptyName: Story = {
  ...renameDialog({ currentName: 'Chapter 1' }),
  play: async () => {
    const input = await screen.findByRole('textbox');
    await userEvent.clear(input);
    await userEvent.tab();
    await expect(screen.getByTestId('rename-confirm-button')).toBeDisabled();
  },
};
