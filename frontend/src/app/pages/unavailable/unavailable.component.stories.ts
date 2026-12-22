import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { UnavailableComponent } from './unavailable.component';

const meta: Meta<UnavailableComponent> = {
  title: 'Pages/Unavailable',
  component: UnavailableComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<UnavailableComponent>;

/** Shown when the server can't be reached at startup. */
export const Default: Story = {};
