import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { screen, userEvent } from 'storybook/test';

import { apiError } from '../../../testing/stories/story-api';
import { type StoryAppOptions } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  PolicyAcceptanceDialogComponent,
  type PolicyAcceptanceDialogData,
} from './policy-acceptance-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Policy Acceptance',
};

export default meta;
type Story = StoryObj;

/** The dialog as `PolicyAcceptanceService` opens it. */
function policyDialog(
  data: Partial<PolicyAcceptanceDialogData> = {},
  api: StoryAppOptions['api'] = {}
): Story {
  return dialogStory(
    PolicyAcceptanceDialogComponent,
    {
      data: { version: '2026-01', isUpdate: false, ...data },
      disableClose: true,
      width: '480px',
      maxWidth: '95vw',
    },
    {
      mode: 'server',
      features: {
        hasPrivacyPolicy: true,
        hasTerms: true,
        requirePolicyAcceptance: true,
        policyVersion: '2026-01',
      },
      api,
    }
  );
}

const ACCEPT_ROUTE = 'POST /api/v1/users/me/policy-acceptance';

/** Asked on the first sign-in, before anything was accepted. */
export const FirstTime: Story = policyDialog();

/** Asked again because the documents changed since they were accepted. */
export const Updated: Story = policyDialog({ isUpdate: true });

/** The documents changed again while the dialog was open. */
export const ChangedWhileOpen: Story = {
  ...policyDialog({}, { [ACCEPT_ROUTE]: apiError(400) }),
  play: async () => {
    await userEvent.click(
      await screen.findByTestId('policy-acceptance-accept')
    );
    await screen.findByTestId('policy-acceptance-changed');
  },
};

/** The server could not record the answer. */
export const SaveFailed: Story = {
  ...policyDialog({}, { [ACCEPT_ROUTE]: apiError(500) }),
  play: async () => {
    await userEvent.click(
      await screen.findByTestId('policy-acceptance-accept')
    );
    await screen.findByTestId('policy-acceptance-failed');
  },
};
