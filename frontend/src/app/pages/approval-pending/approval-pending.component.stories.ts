import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { ApprovalPendingComponent } from './approval-pending.component';

const meta: Meta<ApprovalPendingComponent> = {
  title: 'Pages/Approval Pending',
  component: ApprovalPendingComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<ApprovalPendingComponent>;

/** Right after registering on a server where an admin approves new accounts. */
export const Pending: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      features: {
        userApprovalRequired: true,
        defaultServerName: 'The Lamplight Writers',
      },
      route: { queryParams: { username: 'marlowe', name: 'Iris Marlowe' } },
    }),
  ],
};

/** An admin turned the registration down. */
export const Rejected: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      features: {
        userApprovalRequired: true,
        defaultServerName: 'The Lamplight Writers',
      },
      route: { queryParams: { username: 'marlowe', status: 'rejected' } },
    }),
  ],
};

/** The card, server name and theme button share a phone screen. */
export const Phone: Story = {
  ...Pending,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
