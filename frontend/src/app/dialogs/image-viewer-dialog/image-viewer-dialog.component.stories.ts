import { inject } from '@angular/core';
import { MediaProjectTagService } from '@services/project/media-project-tag.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  ImageViewerDialogComponent,
  type ImageViewerDialogData,
} from './image-viewer-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Image Viewer',
  decorators: [
    storyApp({
      project: 'worldbuilding-demo',
      setup: () => {
        inject(MediaProjectTagService).addTag('img-elara', 'protagonist');
      },
    }),
  ],
};

export default meta;
type Story = StoryObj;

const viewer = (data: ImageViewerDialogData) =>
  dialogStory(ImageViewerDialogComponent, {
    data,
    width: '100vw',
    height: '100vh',
    maxWidth: '100vw',
    maxHeight: '100vh',
    panelClass: 'image-viewer-dialog-panel',
  });

const elara: ImageViewerDialogData = {
  imageUrl: 'assets/project-templates/worldbuilding-demo/media/elara.jpg',
  fileName: 'elara.jpg',
  mediaId: 'img-elara',
  canEdit: true,
  metadata: {
    category: 'Generated',
    size: '203.5 KB',
    date: 'Dec 21, 2024',
    generationPrompt:
      'Portrait of a half-elf ranger with silver hair, standing in a moonlit forest, soft watercolour, muted greens and blues.',
    generationModel: 'painterly-v2',
    generationSize: '1024x1024',
  },
};

/** From the media library, with the picture's element and tag below it. */
export const Default: Story = viewer(elara);

/** With the details open, including the prompt it was made from. */
export const Details: Story = {
  ...Default,
  play: async () => {
    await userEvent.click(
      await screen.findByRole('button', { name: 'Show info' })
    );
    await expect(await screen.findByText('painterly-v2')).toBeInTheDocument();
  },
};

/** For someone who can only look: no tags, change or delete. */
export const ReadOnly: Story = viewer({ ...elara, canEdit: false });

/** The picture of an element, opened from its page. */
export const ElementPicture: Story = viewer({
  imageUrl: 'assets/project-templates/worldbuilding-demo/media/thornwood.jpg',
  fileName: 'Thornwood Forest',
  canEdit: true,
});

/** On a phone, with the details open. */
export const Phone: Story = {
  ...Details,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
