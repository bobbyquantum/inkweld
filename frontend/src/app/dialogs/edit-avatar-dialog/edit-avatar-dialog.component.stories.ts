import { inject } from '@angular/core';
import { LocalStorageService } from '@services/local/local-storage.service';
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

const config = { disableClose: true, width: '400px' };
const dialog = dialogStory(EditAvatarDialogComponent, config);

/** Before a picture is chosen. */
export const Empty: Story = dialog;

/** Somebody who has a picture can also go back to the pattern. */
export const WithPicture: Story = {
  ...dialogStory(EditAvatarDialogComponent, config, {
    setup: async () => {
      const storage = inject(LocalStorageService);
      await storage.saveUserAvatar('ada', await portrait());
    },
  }),
  play: async () => {
    const remove = await screen.findByRole('button', { name: /Remove Image/ });
    await expect(remove).toBeEnabled();
  },
};

/** Cropping the chosen picture, with a preview of the result. */
export const Cropping: Story = {
  ...dialog,
  play: async () => {
    await userEvent.upload(
      await screen.findByLabelText('Choose avatar image'),
      await portrait()
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    );
  },
};

/** On a phone. */
export const Phone: Story = {
  ...Cropping,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
