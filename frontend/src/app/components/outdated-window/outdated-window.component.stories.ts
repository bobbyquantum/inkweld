import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { OutdatedWindowComponent } from './outdated-window.component';

const meta: Meta<OutdatedWindowComponent> = {
  title: 'Components/Outdated Window',
  component: OutdatedWindowComponent,
};

export default meta;
type Story = StoryObj<OutdatedWindowComponent>;

/** A newer Inkweld has just started in another window. */
export const UpdatedElsewhere: Story = { args: { reloaded: false } };

/** The page was loaded with an older Inkweld, as after a rollback. */
export const OlderVersionLoaded: Story = { args: { reloaded: true } };
