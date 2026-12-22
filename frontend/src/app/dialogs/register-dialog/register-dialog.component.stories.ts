import { inject } from '@angular/core';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { ThemeService } from '@themes/theme.service';
import { expect, screen, userEvent } from 'storybook/test';

import {
  storyApp,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { RegisterDialogComponent } from './register-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Register',
};

export default meta;
type Story = StoryObj;

/** The app registers its logo icons with the theme; keep the story's theme. */
function registerIcons(): void {
  const { className } = document.body;
  inject(ThemeService).initTheme();
  document.body.className = className;
}

/** The dialog as the home page opens it for a visitor. */
function registerDialog(
  features: StoryAppOptions['features'] = {},
  providers = { github: true, oidc: false }
): Story {
  const story = dialogStory(RegisterDialogComponent, {
    autoFocus: true,
    panelClass: 'register-dialog-panel',
  });
  return {
    ...story,
    decorators: [
      story.decorators ?? [],
      storyApp({
        mode: 'server',
        user: null,
        features,
        setup: registerIcons,
        api: {
          'GET /api/v1/auth/providers': { providers },
          'GET /api/v1/users/check-username': {
            available: false,
            suggestions: ['ada-writes', 'adaquill', 'ada1815'],
          },
        },
      }),
    ].flat(),
  };
}

/** A server that takes passwords and GitHub accounts. */
export const Default: Story = registerDialog();

/** The username is taken: free ones are suggested. */
export const UsernameTaken: Story = {
  ...registerDialog(),
  play: async () => {
    await userEvent.type(await screen.findByLabelText(/username/i), 'ada');
    await userEvent.tab();
    await expect(await screen.findByText('adaquill')).toBeVisible();
  },
};

/** A server without passwords: the account gets a passkey instead. */
export const Passkey: Story = registerDialog(
  { passwordLoginEnabled: false },
  { github: false, oidc: false }
);

/** A server with an email requirement and policies to accept. */
export const PolicyAndEmail: Story = registerDialog({
  requireEmail: true,
  hasPrivacyPolicy: true,
  hasTerms: true,
  requirePolicyAcceptance: true,
  policyVersion: '2026-01',
});

/** The form on a phone. */
export const Phone: Story = {
  ...registerDialog(),
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
