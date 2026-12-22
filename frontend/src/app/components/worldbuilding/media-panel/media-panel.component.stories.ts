import { inject } from '@angular/core';
import { MediaTagService } from '@services/media-tag/media-tag.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../../testing/stories/story-app';
import { MediaPanelComponent } from './media-panel.component';

const tagMore = () => {
  const tags = inject(MediaTagService);
  for (const media of ['img-theron', 'img-mira', 'img-silverhollow']) {
    tags.addTag(media, 'char-elara');
  }
};

const meta: Meta<MediaPanelComponent> = {
  title: 'Project/Media Panel',
  component: MediaPanelComponent,
  args: {
    elementId: 'char-elara',
    username: STORY_USER.username,
    slug: STORY_PROJECT_SLUG,
  },
};

export default meta;
type Story = StoryObj<MediaPanelComponent>;

/** The pictures tagged with a character. */
export const Default: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo', setup: tagMore })],
};

/** An element with no pictures. */
export const Empty: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { elementId: 'org-council' },
};

/** The pictures on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'worldbuilding-demo', setup: tagMore })],
};
