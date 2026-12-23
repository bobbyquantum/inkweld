import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { TimeSystemEditPageComponent } from './time-system-edit-page.component';

const meta: Meta<TimeSystemEditPageComponent> = {
  title: 'Project/Time System Editor',
  component: TimeSystemEditPageComponent,
  // The width the project settings give it.
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 900px; margin: 0 auto">${story}</div>`
    ),
  ],
  args: { systemId: null },
};

export default meta;
type Story = StoryObj<TimeSystemEditPageComponent>;

/** Designing a new calendar, from scratch or from a template. */
export const Creating: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
};

/** Editing the calendar of the demo world. */
export const Editing: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { systemId: 'moonveil-reckoning' },
};

/** The calendar was deleted while its editor was open. */
export const NotFound: Story = {
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { systemId: 'harbour-calendar' },
};

/** The editor on a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: { systemId: 'moonveil-reckoning' },
};
