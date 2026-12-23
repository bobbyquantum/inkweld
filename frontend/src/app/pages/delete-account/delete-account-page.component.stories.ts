import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { API_PENDING } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { DeleteAccountPageComponent } from './delete-account-page.component';

const meta: Meta<DeleteAccountPageComponent> = {
  title: 'Pages/Delete Account',
  component: DeleteAccountPageComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<DeleteAccountPageComponent>;

/** Signed in: what will be removed, and the button that starts it. */
export const SignedIn: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      features: { defaultServerName: 'The Lamplight Writers' },
    }),
  ],
};

/** Signed out: asks to sign in first, then comes back here. */
export const SignedOut: Story = {
  decorators: [storyApp({ mode: 'server', user: null })],
};

/** A browser profile has no account to delete. */
export const LocalProfile: Story = {
  decorators: [storyApp()],
};

/** Where deleting the account ends. */
export const Deleted: Story = {
  decorators: [
    storyApp({ mode: 'none', route: { queryParams: { deleted: '1' } } }),
  ],
};

/** Finding out whether anyone is signed in. */
export const Loading: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      api: { 'GET /api/v1/users/me': API_PENDING },
    }),
  ],
};
