import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { API_PENDING } from '../../../testing/stories/story-api';
import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  MediaSelectorDialogComponent,
  type MediaSelectorDialogData,
} from './media-selector-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Media Selector',
};

export default meta;
type Story = StoryObj;

const MEDIA_ROUTE = `GET /api/v1/media/${STORY_USER.username}/${STORY_PROJECT_SLUG}`;

/** The dialog as `DialogGatewayService` opens it, over its own app state. */
function mediaSelector(
  app: StoryAppOptions,
  data: Partial<MediaSelectorDialogData> = {}
): Story {
  return dialogStory(
    MediaSelectorDialogComponent,
    {
      data: {
        username: STORY_USER.username,
        slug: STORY_PROJECT_SLUG,
        filterType: 'image',
        ...data,
      },
      width: '600px',
      maxWidth: '95vw',
      maxHeight: '80vh',
    }, // The dialog asks for the server's list on every kind of profile.
    { api: { [MEDIA_ROUTE]: { items: [], total: 0 } }, ...app }
  );
}

const PIXEL =
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#2f6f73"/></svg>';

const serverImages = ['harbour-at-dusk.jpg', 'elara-portrait.png'].map(
  filename => ({
    filename,
    mimeType: filename.endsWith('png') ? 'image/png' : 'image/jpeg',
    size: 182_000,
    uploadedAt: '2026-03-14T09:30:00.000Z',
  })
);

/** The project's images, with one picked. */
export const PickOne: Story = {
  ...mediaSelector({ project: 'worldbuilding-demo' }),
  play: async () => {
    const [first] = await screen.findAllByTestId(/^media-selector-item-/);
    await userEvent.click(first);
    await expect(screen.getByTestId('media-selector-confirm')).toBeEnabled();
  },
};

/** Tagging media on an element: several images can be picked at once. */
export const PickSeveral: Story = {
  ...mediaSelector(
    { project: 'worldbuilding-demo' },
    { title: 'Select media to tag', multiSelect: true }
  ),
  play: async () => {
    const items = await screen.findAllByTestId(/^media-selector-item-/);
    await userEvent.click(items[0]);
    await userEvent.click(items[2]);
    await expect(
      screen.getByTestId('media-selector-confirm')
    ).toHaveTextContent('2');
  },
};

/** A search that matches no image. */
export const NoMatch: Story = {
  ...mediaSelector({ project: 'worldbuilding-demo' }),
  play: async () => {
    await userEvent.type(await screen.findByRole('textbox'), 'lighthouse');
    await expect(screen.queryAllByTestId(/^media-selector-item-/)).toHaveLength(
      0
    );
  },
};

/** A project without images yet. */
export const Empty: Story = mediaSelector({ project: 'novel-empty' });

/** Choosing a picture for a visual novel: new ones can be added right here. */
export const WithUpload: Story = {
  ...mediaSelector(
    { project: 'novel-empty' },
    { title: 'Choose a picture', allowUpload: true }
  ),
  play: async () => {
    await userEvent.upload(
      await screen.findByTestId('media-selector-file'),
      new File([PIXEL], 'lighthouse.svg', { type: 'image/svg+xml' })
    );
    await screen.findByTestId(/^media-selector-item-/);
    await expect(screen.getByTestId('media-selector-confirm')).toBeEnabled();
  },
};

/** Images that are only on the server download as soon as the dialog opens. */
export const DownloadingFromServer: Story = mediaSelector({
  mode: 'server',
  api: {
    [MEDIA_ROUTE]: { items: serverImages, total: serverImages.length },
    [`${MEDIA_ROUTE}/*`]: API_PENDING,
  },
});
