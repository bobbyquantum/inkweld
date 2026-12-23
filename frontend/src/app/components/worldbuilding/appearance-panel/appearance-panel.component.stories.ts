import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import {
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../../testing/stories/story-app';
import { AppearancePanelComponent } from './appearance-panel.component';

const meta: Meta<AppearancePanelComponent> = {
  title: 'Project/Appearance Panel',
  component: AppearancePanelComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 640px">${story}</div>`
    ),
  ],
  args: {
    elementId: 'loc-thornwood',
    username: STORY_USER.username,
    slug: STORY_PROJECT_SLUG,
    canWrite: true,
  },
};

export default meta;
type Story = StoryObj<AppearancePanelComponent>;

/** The backgrounds saved for a place in the demo world. */
export const Saved: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** An element that looks like the rest of the app. */
export const Unstyled: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { elementId: 'char-elara' },
};

/** The backgrounds on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};
