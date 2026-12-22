import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { AboutComponent } from './about.component';

const meta: Meta<AboutComponent> = {
  title: 'Pages/About',
  component: AboutComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [storyApp()],
};

export default meta;
type Story = StoryObj<AboutComponent>;

/** Version, libraries, licences and links. */
export const Default: Story = {};

/** The same cards in one narrow column. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
