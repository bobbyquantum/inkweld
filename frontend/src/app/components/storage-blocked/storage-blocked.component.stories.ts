import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { StorageBlockedComponent } from './storage-blocked.component';

const meta: Meta<StorageBlockedComponent> = {
  title: 'Components/Storage Blocked',
  component: StorageBlockedComponent,
};

export default meta;
type Story = StoryObj<StorageBlockedComponent>;

/** The browser is set to let no website store anything. */
export const Default: Story = {};
