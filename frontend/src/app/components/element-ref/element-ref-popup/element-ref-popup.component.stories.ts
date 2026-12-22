import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { fn } from 'storybook/test';

import { storyApp } from '../../../../testing/stories/story-app';
import { ElementRefPopupComponent } from './element-ref-popup.component';

const meta: Meta<ElementRefPopupComponent> = {
  title: 'Project/Element Reference Popup',
  component: ElementRefPopupComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [storyApp({ project: 'worldbuilding-demo' })],
  args: {
    position: { x: 40, y: 40 },
    initialQuery: '',
    selected: fn(),
    closed: fn(),
  },
};

export default meta;
type Story = StoryObj<ElementRefPopupComponent>;

/** Typing @ in a document lists what it could refer to. */
export const Opened: Story = {};

/** Narrowed down by name. */
export const Searching: Story = {
  args: { initialQuery: 'moon' },
};

/** Nothing has that name. */
export const NoMatch: Story = {
  args: { initialQuery: 'Zebulon' },
};
