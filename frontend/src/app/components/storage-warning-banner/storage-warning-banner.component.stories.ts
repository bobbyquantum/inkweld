import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { StorageWarningBannerComponent } from './storage-warning-banner.component';

const meta: Meta<StorageWarningBannerComponent> = {
  title: 'Components/Storage Warning Banner',
  component: StorageWarningBannerComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [
    storyApp(),
    // The surface colours come from the home page
    componentWrapperDecorator(
      story => `
        <div style="padding-top: 24px; --s: var(--sys-surface);
                    --t1: var(--sys-on-surface);
                    --t2: var(--sys-on-surface-variant);
                    --b: var(--sys-outline-variant)">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<StorageWarningBannerComponent>;

/** The bookshelf of a Browser profile in Safari on a Mac. */
export const BrowserProfile: Story = {};

/** The buttons go below the text on an iPhone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
