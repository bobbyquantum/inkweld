import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect } from 'storybook/test';

import { apiError } from '../../../testing/stories/story-api';
import { STORY_USER, storyApp } from '../../../testing/stories/story-app';
import { ProfileBannerComponent } from './profile-banner.component';

let banner: Blob;

const withBanner = (answer: unknown) =>
  storyApp({
    mode: 'server',
    api: { 'GET /api/v1/users/*/banner': answer },
    setup: async () => {
      const image = await fetch(
        'assets/project-templates/ttrpg-demo/media/img-chapter-1-saltmere.jpg'
      );
      banner = await image.blob();
    },
  });

const meta: Meta<ProfileBannerComponent> = {
  title: 'Components/Profile Banner',
  component: ProfileBannerComponent,
  decorators: [
    // The banner brings no frame of its own, so an outline shows its box
    componentWrapperDecorator(
      story => `
        <div style="max-width: 720px; outline: 1px dashed var(--sys-outline)">
          ${story}
        </div>`
    ),
  ],
  args: { username: STORY_USER.username, version: 0, alt: 'Profile banner' },
};

export default meta;
type Story = StoryObj<ProfileBannerComponent>;

/** The banner across the top of a profile. */
export const Default: Story = {
  decorators: [withBanner(() => banner)],
  play: async ({ canvas }) => {
    await expect(await canvas.findByRole('img')).toBeVisible();
  },
};

/** Without an image the space stays, so the page doesn't jump. */
export const NotAvailable: Story = { decorators: [withBanner(apiError(404))] };
