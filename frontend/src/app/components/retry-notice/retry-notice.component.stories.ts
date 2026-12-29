import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { RetryNoticeComponent } from './retry-notice.component';

const meta: Meta<RetryNoticeComponent> = {
  title: 'Components/Retry Notice',
  component: RetryNoticeComponent,
  decorators: [storyApp()],
  args: {
    message:
      "The server's list could not be loaded. Snapshots from your other devices may be missing here.",
  },
};

export default meta;
type Story = StoryObj<RetryNoticeComponent>;

/** Above the part of a list that could be loaded. */
export const Default: Story = {};

/** The same on a phone. */
export const OnPhone: Story = {
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
