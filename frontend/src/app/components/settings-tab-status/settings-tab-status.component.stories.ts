import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { SettingsTabStatusComponent } from './settings-tab-status.component';

const meta: Meta<SettingsTabStatusComponent> = {
  title: 'Components/Settings Tab Status',
  component: SettingsTabStatusComponent,
  tags: ['autodocs'],
  argTypes: { error: { control: 'text' } },
  args: { isLoading: false, error: null },
};

export default meta;
type Story = StoryObj<SettingsTabStatusComponent>;

/** While the tab loads its list. */
export const Loading: Story = { args: { isLoading: true } };

/** Loading failed, with a way to try again. */
export const LoadFailed: Story = {
  args: { error: 'Failed to load element templates' },
};
