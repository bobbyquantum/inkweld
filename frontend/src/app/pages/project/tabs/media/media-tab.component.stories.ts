import { inject } from '@angular/core';
import {
  type GenerationJob,
  ImageGenerationService,
} from '@services/ai/image-generation.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent } from 'storybook/test';

import {
  projectTab,
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../../../testing/stories/story-app';
import { MediaTabComponent } from './media-tab.component';

/** The tab remembers its search in the browser; each story starts without. */
const forgetSearch = () => {
  const prefix = `media-tab:${STORY_USER.username}:${STORY_PROJECT_SLUG}`;
  localStorage.removeItem(`${prefix}:search`);
  localStorage.removeItem(`${prefix}:filters`);
};

const meta: Meta<MediaTabComponent> = {
  title: 'Project/Media Tab',
  component: MediaTabComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
  beforeEach: forgetSearch,
};

export default meta;
type Story = StoryObj<MediaTabComponent>;

/** The pictures of a world, tagged with the characters and places in them. */
export const Library: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  play: async ({ canvas }) => {
    await canvas.findByTestId('media-grid');
  },
};

const job = (
  id: string,
  status: GenerationJob['status'],
  prompt: string,
  changes: Partial<GenerationJob> = {}
): GenerationJob => ({
  id,
  projectKey: `${STORY_USER.username}/${STORY_PROJECT_SLUG}`,
  request: { prompt, profileId: 'painterly' },
  status,
  message: '',
  images: [],
  createdAt: new Date(),
  savedMediaIds: [],
  providerType: 'falai',
  ...changes,
});

/** Images are being made, one couldn't be, and there was no room for another. */
export const GeneratedImages: Story = {
  decorators: [
    storyApp({
      project: 'worldbuilding-demo',
      setup: () =>
        inject(ImageGenerationService).jobs.set([
          job(
            'running',
            'generating',
            'Thornwood Forest at dusk, lanterns between the trees'
          ),
          job(
            'failed',
            'failed',
            'Elara Nightwhisper on the walls of Silverhollow, her cloak in the wind',
            { error: 'Rate limit reached. Try again in a minute.' }
          ),
          job(
            'unsaved',
            'completed',
            'The council of Silverhollow around a map',
            { images: [{ index: 0, b64Json: 'YQ==' }], savedMediaIds: [null] }
          ),
        ]),
    }),
  ],
  play: async ({ canvas }) => {
    await expect(await canvas.findAllByTestId('generation-job')).toHaveLength(
      3
    );
    await expect(canvas.getAllByTestId('generation-job-again')).toHaveLength(2);
  },
};

/** The same on a phone. */
export const GeneratedImagesPhone: Story = {
  ...GeneratedImages,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** The library on a phone. */
export const Phone: Story = {
  ...Library,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** The filters open beside the pictures. */
export const FiltersOpen: Story = {
  ...Library,
  play: async ({ canvas }) => {
    await canvas.findByTestId('media-grid');
    await userEvent.click(canvas.getByTestId('media-filter-button'));
    await expect(await canvas.findByTestId('filter-panel')).toBeVisible();
  },
};

/** A search that finds nothing. */
export const NoMatch: Story = {
  ...Library,
  play: async ({ canvas }) => {
    await canvas.findByTestId('media-grid');
    await userEvent.type(canvas.getByTestId('media-search-input'), 'dragon');
    await expect(await canvas.findByTestId('empty-card')).toBeVisible();
  },
};

/** A project without any media. */
export const Empty: Story = {
  decorators: [storyApp({ project: 'novel-empty' })],
};

/** A viewer can look and download, but not add, tag or delete. */
export const ReadOnly: Story = {
  ...Library,
  decorators: [storyApp({ project: 'worldbuilding-demo', readOnly: true })],
};
