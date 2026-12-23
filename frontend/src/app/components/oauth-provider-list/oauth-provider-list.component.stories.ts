import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, screen } from 'storybook/test';

import { API_PENDING, apiError } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { OAuthProviderListComponent } from './oauth-provider-list.component';

const providers = (answer: unknown) =>
  storyApp({
    mode: 'server',
    user: null,
    api: { 'GET /api/v1/auth/providers': answer },
  });

const meta: Meta<OAuthProviderListComponent> = {
  title: 'Components/OAuth Provider List',
  component: OAuthProviderListComponent,
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 360px">${story}</div>`
    ),
  ],
  args: { isRegisterContext: false },
};

export default meta;
type Story = StoryObj<OAuthProviderListComponent>;

/** Both ways a server can offer to sign in with another account. */
export const SignIn: Story = {
  decorators: [providers({ providers: { github: true, oidc: true } })],
};

/** The same list in the registration dialog. */
export const Register: Story = {
  args: { isRegisterContext: true },
  decorators: [providers({ providers: { github: true, oidc: false } })],
};

/** While the server is asked what it offers. */
export const Loading: Story = { decorators: [providers(API_PENDING)] };

/** The server couldn't say, so a message replaces the list. */
export const LoadFailed: Story = {
  decorators: [providers(apiError(500))],
  play: async () => {
    await expect(await screen.findByRole('button')).toBeVisible();
  },
};
