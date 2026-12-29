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

/** Pick a file and wait until the cropper shows it. */
async function pick(file: File): Promise<void> {
  await userEvent.upload(
    await screen.findByTestId('insert-image-file-input'),
    file
  );
  await waitFor(() =>
    expect(screen.getByTestId('insert-image-apply')).toBeEnabled()
  );
  await waitFor(() =>
    expect(document.querySelector('.ngx-ic-cropper')).toBeVisible()
  );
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
    await pick(await portrait());
    await expect(screen.getByTestId('insert-image-size')).toHaveTextContent(
      'Size: 512 × 512 pixels'
    );
    await expect(
      screen.queryByTestId('insert-image-full-size')
    ).not.toBeInTheDocument();
  },
};

/** A scan of a map from the author's disk, larger than a page needs it. */
async function largeMap(): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = 4000;
  canvas.height = 3000;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#e8d9b0';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#7ba7bc';
  context.fillRect(0, 1900, canvas.width, 1100);
  context.fillStyle = '#3a2a10';
  context.font = '260px serif';
  context.fillText('Harbour of Ellen', 1100, 1500);
  const png = await new Promise<Blob | null>(resolve => {
    canvas.toBlob(resolve);
  });
  return new File([png!], 'Harbour map.png', { type: 'image/png' });
}

/** An image with more pixels than the page shows can keep them. */
export const LargeImage: Story = {
  ...Default,
  play: async () => {
    await pick(await largeMap());
    const size = screen.getByTestId('insert-image-size');
    await expect(size).toHaveTextContent('Size: 2048 × 1536 pixels');

    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Keep the full size' })
    );
    await expect(size).toHaveTextContent('Size: 4000 × 3000 pixels');

    // The right edge of the frame, with the keyboard
    const frame = document.querySelector<HTMLElement>('.ngx-ic-cropper')!;
    const shownWidth = frame.getBoundingClientRect().width;
    frame.focus();
    await userEvent.keyboard('9{Shift>}{Alt>}{ArrowLeft}{/Alt}{/Shift}');
    const width = Math.round((4000 * (shownWidth - 9)) / shownWidth);
    await expect(size).toHaveTextContent(`Size: ${width} × 3000 pixels`);
  },
};

/** On a phone. */
export const Phone: Story = {
  ...Cropping,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** On a phone, the size has a line of its own. */
export const LargeImageOnAPhone: Story = {
  ...LargeImage,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
