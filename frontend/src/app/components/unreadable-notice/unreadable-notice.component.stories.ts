import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { UnreadableNoticeComponent } from './unreadable-notice.component';

const meta: Meta<UnreadableNoticeComponent> = {
  title: 'Components/Unreadable Notice',
  component: UnreadableNoticeComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<UnreadableNoticeComponent>;

/** In the place of a whole project. */
export const Project: Story = {
  args: { what: 'project' },
  decorators: [storyApp()],
};

/** In a tab, where the server could help. */
export const DocumentWithServer: Story = {
  args: { what: 'document' },
  decorators: [storyApp({ mode: 'server' })],
};

/** In a tab on a phone. */
export const EntryOnPhone: Story = {
  args: { what: 'entry' },
  decorators: [storyApp()],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
