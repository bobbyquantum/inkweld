import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { EditAvatarDialogComponent } from './edit-avatar-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Edit Avatar',
  decorators: [storyApp()],
};

export default meta;
type Story = StoryObj;

/** A picture from the author's disk: a portrait of the demo world. */
async function portrait(): Promise<File> {
  const response = await fetch(
    'assets/project-templates/worldbuilding-demo/media/elara.jpg'
  );
  return new File([await response.blob()], 'elara-portrait.jpg', {
    type: 'image/jpeg',
  });
}

const dialog = dialogStory(EditAvatarDialogComponent, {
  disableClose: true,
  width: '400px',
});

/** Before a picture is chosen. */
export const Empty: Story = dialog;

/** Cropping the chosen picture, with a preview of the result. */
export const Cropping: Story = {
  ...dialog,
  play: async () => {
    await userEvent.upload(
      await screen.findByLabelText('Choose avatar image'),
      await portrait()
    );
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled(),
      { timeout: 5000 }
    );
  },
};

/** On a phone. */
export const Phone: Story = {
  ...Cropping,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
