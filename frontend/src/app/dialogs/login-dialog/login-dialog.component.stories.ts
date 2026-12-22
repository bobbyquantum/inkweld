import { inject } from '@angular/core';
import { type SystemFeatures } from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { ThemeService } from '@themes/theme.service';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import {
  API_PENDING,
  apiError,
  type StoryRoutes,
} from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { LoginDialogComponent } from './login-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Login',
};

export default meta;
type Story = StoryObj;

/** The app registers its logo icons with the theme; keep the story's theme. */
function registerIcons(): void {
  const { className } = document.body;
  inject(ThemeService).initTheme();
  document.body.className = className;
}

/** Signed out, on a server with these `features` and answers. */
function login(
  features: Partial<SystemFeatures> = {},
  api: StoryRoutes = {}
): Story {
  const story = dialogStory(LoginDialogComponent, {
    autoFocus: true,
    panelClass: 'login-dialog-panel',
  });
  return {
    ...story,
    decorators: [
      story.decorators ?? [],
      storyApp({
        mode: 'server',
        user: null,
        features,
        api: { 'GET /api/v1/auth/providers': { providers: {} }, ...api },
        setup: registerIcons,
      }),
    ].flat(),
  };
}

/** A password, or a passkey if the author set one up. */
export const Default: Story = login();

/** A server that also takes other accounts and has policies to read. */
export const OtherAccounts: Story = login(
  { hasPrivacyPolicy: true, hasTerms: true },
  {
    'GET /api/v1/auth/providers': {
      providers: { github: true, google: true, discord: true },
    },
  }
);

/** The wrong password. */
export const WrongPassword: Story = {
  ...login(
    {},
    { 'POST /api/v1/auth/login': apiError(401, 'Invalid credentials') }
  ),
  play: async () => {
    await userEvent.type(await screen.findByTestId('username-input'), 'ada');
    await userEvent.type(screen.getByTestId('password-input'), 'lantern-1907');
    const button = screen.getByTestId('login-button');
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    await expect(
      await screen.findByTestId('password-error')
    ).toBeInTheDocument();
  },
};

/** A server without passwords, where a passkey is the way in. */
export const PasskeyOnly: Story = login({ passwordLoginEnabled: false });

/** Waiting for the browser's passkey prompt. */
export const WaitingForPasskey: Story = {
  ...login(
    { passwordLoginEnabled: false },
    { 'POST /api/v1/auth/passkeys/login/start': API_PENDING }
  ),
  play: async () => {
    await userEvent.click(await screen.findByTestId('passkey-login-button'));
    await expect(
      await screen.findByTestId('passkey-cancel-link')
    ).toBeInTheDocument();
  },
};

/** A server that only takes accounts of the organization. */
export const SingleSignOn: Story = login(
  { oidcOnly: true, passwordLoginEnabled: false, passkeysEnabled: false },
  { 'GET /api/v1/auth/providers': { providers: { oidc: true } } }
);

/** On a phone. */
export const Phone: Story = {
  ...OtherAccounts,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
