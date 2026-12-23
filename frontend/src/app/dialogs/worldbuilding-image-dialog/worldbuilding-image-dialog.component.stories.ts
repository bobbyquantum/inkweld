import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  WorldbuildingImageDialogComponent,
  type WorldbuildingImageDialogData,
} from './worldbuilding-image-dialog.component';

const PORTRAIT = 'assets/project-templates/worldbuilding-demo/media/elara.jpg';

const meta: Meta = {
  title: 'Dialogs/Worldbuilding Image',
};

export default meta;
type Story = StoryObj;

/** The dialog as a worldbuilding page opens it. */
function imageDialog(currentImage?: string, app: StoryAppOptions = {}): Story {
  const data: WorldbuildingImageDialogData = {
    elementId: 'char-elara',
    elementName: 'Elara Nightwhisper',
    username: STORY_USER.username,
    slug: STORY_PROJECT_SLUG,
    currentImage,
  };
  return dialogStory(
    WorldbuildingImageDialogComponent,
    {
      data,
      width: '500px',
      maxWidth: '95vw',
      maxHeight: '90vh',
    },
    app
  );
}

/** A character without a picture. */
export const NoImage: Story = imageDialog();

/** A character with one, which can be removed. */
export const CurrentImage: Story = imageDialog(PORTRAIT);

/** On a server that can make images. */
export const WithImageGeneration: Story = imageDialog(undefined, {
  mode: 'server',
  aiAllowed: true,
});

/** Cutting an uploaded picture to a square. */
export const Cropping: Story = {
  ...imageDialog(),
  play: async () => {
    const picture = await (await fetch(PORTRAIT)).blob();
    await userEvent.upload(
      await screen.findByLabelText('Select image file'),
      new File([picture], 'elara.jpg', { type: 'image/jpeg' })
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /apply/i })).toBeEnabled()
    );
  },
};
