import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { KeyboardShortcutsDialogComponent } from './keyboard-shortcuts-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Keyboard Shortcuts',
  decorators: [storyApp()],
};

export default meta;
type Story = StoryObj;

const dialog = dialogStory(KeyboardShortcutsDialogComponent, {
  width: '640px',
  maxWidth: '92vw',
  maxHeight: '85vh',
  restoreFocus: true,
});

/** Every shortcut, by group. */
export const Default: Story = dialog;

/** Only the shortcuts that match. */
export const Filtered: Story = {
  ...dialog,
  play: async () => {
    await userEvent.type(
      await screen.findByTestId('keyboard-shortcuts-filter'),
      'heading'
    );
    await expect(screen.queryByTestId('keyboard-shortcuts-empty')).toBeNull();
  },
};

/** No shortcut matches. */
export const NoMatch: Story = {
  ...dialog,
  play: async () => {
    await userEvent.type(
      await screen.findByTestId('keyboard-shortcuts-filter'),
      'summon dragon'
    );
    await expect(
      await screen.findByTestId('keyboard-shortcuts-empty')
    ).toBeInTheDocument();
  },
};

/** On a phone. */
export const Phone: Story = {
  ...dialog,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
