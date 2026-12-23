import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { NotFoundComponent } from './not-found.component';

const meta: Meta<NotFoundComponent> = {
  title: 'Pages/Not Found',
  component: NotFoundComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<NotFoundComponent>;

/** Shown for an address that leads nowhere. */
export const Default: Story = {};
