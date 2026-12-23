import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { API_PENDING, apiError } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { OAuthCallbackComponent } from './oauth-callback.component';

const EXCHANGE = 'POST /api/v1/auth/exchange-code';

const meta: Meta<OAuthCallbackComponent> = {
  title: 'Pages/OAuth Callback',
  component: OAuthCallbackComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<OAuthCallbackComponent>;

/** Trading the code from the provider for a session. */
export const SigningIn: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      route: { queryParams: { code: 'story-code' } },
      api: { [EXCHANGE]: API_PENDING },
    }),
  ],
};

/** The person turned the sign-in down at the provider. */
export const Denied: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      route: { queryParams: { error: 'access_denied' } },
    }),
  ],
};

/** The server didn't accept the code. */
export const Failed: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      route: { queryParams: { code: 'story-code' } },
      api: { [EXCHANGE]: apiError(400) },
    }),
  ],
};
