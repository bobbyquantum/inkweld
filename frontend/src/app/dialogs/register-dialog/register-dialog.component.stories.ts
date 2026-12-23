import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { type StoryAppOptions } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { RegisterDialogComponent } from './register-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Register',
};

export default meta;
type Story = StoryObj;

/** The dialog as the home page opens it for a visitor. */
function registerDialog(
  features: StoryAppOptions['features'] = {},
  providers = { github: true, oidc: false }
): Story {
  return dialogStory(
    RegisterDialogComponent,
    {
      autoFocus: true,
      panelClass: 'register-dialog-panel',
    },
    {
      mode: 'server',
      user: null,
      features,
      api: {
        'GET /api/v1/auth/providers': { providers },
        'GET /api/v1/users/check-username': {
          available: false,
          suggestions: ['ada-writes', 'adaquill', 'ada1815'],
        },
      },
    }
  );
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
