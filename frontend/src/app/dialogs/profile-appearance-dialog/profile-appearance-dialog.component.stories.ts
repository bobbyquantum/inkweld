import {
  ProfileBackgroundPlainKind,
  ProfileBackgroundPresetKind,
  ProfileBackgroundPresetPresetId,
} from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { type StoryRequest } from '../../../testing/stories/story-api';
import { STORY_USER, storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  ProfileAppearanceDialogComponent,
  type ProfileAppearanceDialogData,
} from './profile-appearance-dialog.component';

/** A banner drawn here, in the 3:1 shape the server keeps. */
const banner = new Blob(
  [
    `<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="600">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#23395b"/>
          <stop offset="1" stop-color="#e8a87c"/>
        </linearGradient>
      </defs>
      <rect width="1800" height="600" fill="url(#sky)"/>
      <circle cx="1300" cy="400" r="90" fill="#fbe8c8"/>
      <path d="M0 430 Q450 380 900 440 T1800 420 V600 H0Z" fill="#14213d"/>
    </svg>`,
  ],
  { type: 'image/svg+xml' }
);

/** The banner that was uploaded last. */
let uploaded: Blob | null = null;

const meta: Meta = {
  title: 'Dialogs/Profile Appearance',
  decorators: [
    storyApp({
      mode: 'server',
      api: {
        [`GET /api/v1/users/${STORY_USER.username}/banner`]: banner,
        'POST /api/v1/users/me/banner': ({ body }: StoryRequest) => {
          uploaded = (body as FormData).get('banner') as Blob;
          return { message: 'Banner uploaded successfully' };
        },
      },
    }),
  ],
};

export default meta;
type Story = StoryObj;

/** The dialog as `DialogGatewayService` opens it from the profile page. */
const appearanceDialog = (
  appearance: ProfileAppearanceDialogData['appearance']
): Story =>
  dialogStory(ProfileAppearanceDialogComponent, {
    data: { username: STORY_USER.username, appearance },
    width: '560px',
    maxWidth: '95vw',
  });

/** A new profile: no banner and a plain page. */
export const Plain: Story = appearanceDialog({
  hasBanner: false,
  background: { kind: ProfileBackgroundPlainKind.Plain },
});

const dressed = appearanceDialog({
  hasBanner: true,
  background: {
    kind: ProfileBackgroundPresetKind.Preset,
    presetId: ProfileBackgroundPresetPresetId.Dusk,
  },
});

/** A banner and one of the built-in page backgrounds. */
export const BannerAndBackground: Story = dressed;

/** An image was picked and is being cropped to the banner's shape. */
export const Cropping: Story = {
  ...appearanceDialog({
    hasBanner: false,
    background: { kind: ProfileBackgroundPlainKind.Plain },
  }),
  play: async () => {
    const image = await fetch(
      'assets/project-templates/worldbuilding-demo/media/silverhollow.jpg'
    );
    await userEvent.upload(
      await screen.findByTestId('profile-banner-input'),
      new File([await image.blob()], 'silverhollow.jpg', { type: 'image/jpeg' })
    );
    await screen.findByTestId('profile-banner-upload');
  },
};

/** Lettering on nothing stays that way, for the profile card to show through. */
export const TransparentBanner: Story = {
  ...appearanceDialog({
    hasBanner: false,
    background: { kind: ProfileBackgroundPlainKind.Plain },
  }),
  play: async () => {
    uploaded = null;
    const lettering = new OffscreenCanvas(900, 300);
    const pen = lettering.getContext('2d')!;
    pen.fillStyle = '#14213d';
    pen.fillRect(300, 120, 300, 60);
    await userEvent.upload(
      await screen.findByTestId('profile-banner-input'),
      new File([await lettering.convertToBlob()], 'lettering.png', {
        type: 'image/png',
      })
    );
    await userEvent.click(await screen.findByTestId('profile-banner-upload'));

    await waitFor(() => expect(uploaded).not.toBeNull());
    const result = await createImageBitmap(uploaded!);
    pen.clearRect(0, 0, 900, 300);
    pen.drawImage(result, 0, 0, 900, 300);
    const alphaAt = (x: number, y: number) =>
      pen.getImageData(x, y, 1, 1).data[3];
    await expect(alphaAt(5, 5)).toBe(0);
    await expect(alphaAt(450, 150)).toBe(255);
  },
};

/** On a phone the backgrounds wrap and the content scrolls. */
export const Phone: Story = {
  ...dressed,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
