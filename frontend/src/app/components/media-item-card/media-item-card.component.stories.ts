import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import {
  componentWrapperDecorator,
  type Meta,
  moduleMetadata,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, waitFor } from 'storybook/test';

import { MediaItemCardComponent } from './media-item-card.component';

const demoMedia = (path: string) => `assets/project-templates/${path}`;

const meta: Meta<MediaItemCardComponent> = {
  title: 'Components/Media Item Card',
  component: MediaItemCardComponent,
  tags: ['autodocs'],
  decorators: [
    moduleMetadata({ imports: [MatButtonModule, MatIconModule] }),
    componentWrapperDecorator(
      story => `<div style="width: 220px">${story}</div>`
    ),
  ],
  args: {
    imageUrl: demoMedia('worldbuilding-demo/media/silverhollow.jpg'),
    altText: 'silverhollow.jpg',
    isImage: true,
    fileIcon: 'insert_drive_file',
  },
};

export default meta;
type Story = StoryObj<MediaItemCardComponent>;

/** A square picture fills the card. */
export const Image: Story = {};

/** A picture of another shape sits on a blurred copy of itself. */
export const PortraitImage: Story = {
  args: {
    imageUrl: demoMedia('ttrpg-demo/media/cover-the-drowned-lantern.jpg'),
    altText: 'cover-the-drowned-lantern.jpg',
  },
};

/** Other files show an icon for their kind. */
export const AudioFile: Story = {
  args: {
    imageUrl: undefined,
    altText: 'ferry-bell.mp3',
    isImage: false,
    fileIcon: 'audio_file',
  },
};

/** An image that hasn't been downloaded yet. */
export const ImageNotLoaded: Story = {
  args: { imageUrl: undefined, altText: 'thornwood-map.png' },
};

/** Pointing at the card, or tabbing to it, brings up what the host put in it. */
export const WithActions: Story = {
  render: args => ({
    props: args,
    template: `
      <app-media-item-card
        [imageUrl]="imageUrl"
        [altText]="altText"
        [isImage]="isImage"
        [fileIcon]="fileIcon">
        <button cardTopLeft mat-icon-button style="color: white" aria-label="Add a tag">
          <mat-icon>sell</mat-icon>
        </button>
        <button cardTopRight mat-icon-button style="color: white" aria-label="Download">
          <mat-icon>download</mat-icon>
        </button>
        <span cardBottom>silverhollow.jpg</span>
      </app-media-item-card>`,
  }),
  play: async ({ canvas }) => {
    canvas.getByRole('button', { name: 'Download' }).focus();
    await waitFor(() =>
      expect(canvas.getByTestId('card-overlay')).toHaveStyle({ opacity: '1' })
    );
  },
};
