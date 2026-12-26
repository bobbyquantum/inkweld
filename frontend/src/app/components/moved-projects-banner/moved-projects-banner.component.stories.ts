import { inject } from '@angular/core';
import { StorageContextService } from '@services/core/storage-context.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { MovedProjectsBannerComponent } from './moved-projects-banner.component';

/** A Browser profile whose projects were copied to Dropbox. */
const afterMove = (then: (cloudId: string) => void = () => undefined) =>
  storyApp({
    setup: () => {
      const storage = inject(StorageContextService);
      const browser = storage.getActiveConfig()?.id ?? '';
      const cloud = storage.addCloudConfig({
        provider: 'dropbox',
        accountId: 'story-account',
        userProfile: { name: 'Ada Quill', username: 'ada' },
      });
      storage.recordMigration(browser, cloud.id, { projectCount: 3 });
      then(cloud.id);
    },
  });

const meta: Meta<MovedProjectsBannerComponent> = {
  title: 'Components/Moved Projects Banner',
  component: MovedProjectsBannerComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [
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
type Story = StoryObj<MovedProjectsBannerComponent>;

/** The Browser profile has the projects as they were on the day of the move. */
export const OldProfile: Story = { decorators: [afterMove()] };

/** The Cloud Sync profile was removed from this device since. */
export const NewProfileRemoved: Story = {
  decorators: [afterMove(id => inject(StorageContextService).removeConfig(id))],
};

/** The new profile, right after the move. */
export const NewProfile: Story = {
  decorators: [
    afterMove(id => inject(StorageContextService).switchToConfig(id)),
  ],
};

/** The buttons go below the text on a phone. */
export const NewProfilePhone: Story = {
  ...NewProfile,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
