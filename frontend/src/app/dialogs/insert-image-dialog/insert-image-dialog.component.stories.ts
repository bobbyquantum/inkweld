import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { InsertImageDialogComponent } from './insert-image-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Insert Image',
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

/** The dialog in a profile set up by `app`. */
function insertImage(app: StoryAppOptions = {}): Story {
  return dialogStory(
    InsertImageDialogComponent,
    {
      data: { username: STORY_USER.username, slug: STORY_PROJECT_SLUG },
      width: '500px',
      maxWidth: '95vw',
      maxHeight: '90vh',
    },
    app
  );
}

/** In the browser only, a picture comes from the disk or the library. */
export const Default: Story = insertImage();

/** On a server that generates images, that is offered as well. */
export const WithImageGeneration: Story = {
  ...insertImage({
    mode: 'server',
    aiAllowed: true,
  }),
  play: async () => {
    await expect(
      await screen.findByTestId('insert-image-generate')
    ).toBeInTheDocument();
  },
};

/** Cropping the picture before it goes into the document. */
export const Cropping: Story = {
  ...Default,
  play: async () => {
    await userEvent.upload(
      await screen.findByTestId('insert-image-file-input'),
      await portrait()
    );
    await waitFor(() =>
      expect(screen.getByTestId('insert-image-apply')).toBeEnabled()
    );
  },
};

/** On a phone. */
export const Phone: Story = {
  ...Cropping,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
