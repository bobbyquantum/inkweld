import type { StorageUsage } from '@inkweld/index';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { STORY_USER, storyApp } from '../../../testing/stories/story-app';
import { StorageMeterComponent } from './storage-meter.component';

const MB = 1024 * 1024;

const using = (megabytes: number, changes: Partial<StorageUsage> = {}) => {
  const quotaBytes = 500 * MB;
  const usedBytes = megabytes * MB;
  const usage: StorageUsage = {
    enabled: true,
    usedBytes,
    quotaBytes,
    fraction: usedBytes / quotaBytes,
    overSoftLimit: usedBytes >= quotaBytes * 0.8,
    overQuota: usedBytes >= quotaBytes,
    projects: [],
    ...changes,
  };
  return storyApp({
    mode: 'server',
    api: { 'GET /api/v1/users/me/storage': usage },
  });
};

const meta: Meta<StorageMeterComponent> = {
  title: 'Components/Storage Meter',
  component: StorageMeterComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="width: 200px">${story}</div>`
    ),
  ],
  args: { userId: STORY_USER.id, hideWhenUnenforced: false },
};

export default meta;
type Story = StoryObj<StorageMeterComponent>;

/** Plenty of room left. */
export const Default: Story = { decorators: [using(128)] };

/** From 80% of the allowance the icon warns. */
export const NearlyFull: Story = { decorators: [using(438)] };

/** Over the allowance: uploads are paused. */
export const Full: Story = { decorators: [using(512)] };

/** A server without a limit only says how much is used. */
export const NoLimit: Story = {
  decorators: [
    using(1840, { enabled: false, overQuota: false, overSoftLimit: false }),
  ],
};
