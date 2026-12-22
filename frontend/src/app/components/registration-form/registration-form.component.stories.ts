import { UsernameAvailabilityReason } from '@inkweld/index';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { API_PENDING, StoryResponse } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { RegistrationFormComponent } from './registration-form.component';

type Story = StoryObj<RegistrationFormComponent>;
type Canvas = Parameters<NonNullable<Story['play']>>[0]['canvas'];

const CHECK_USERNAME = 'GET /api/v1/users/check-username';
const REGISTER = 'POST /api/v1/auth/register';
const PASSWORD = 'Lantern-unlit-2';

const available = { available: true, suggestions: [] };

/** Fill in the form and send it. */
async function submit(canvas: Canvas): Promise<void> {
  await userEvent.type(await canvas.findByTestId('username-input'), 'imogen');
  await userEvent.type(canvas.getByTestId('password-input'), PASSWORD);
  await userEvent.type(canvas.getByTestId('confirm-password-input'), PASSWORD);
  const button = canvas.getByTestId('register-button');
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
}

const meta: Meta<RegistrationFormComponent> = {
  title: 'Components/Registration Form',
  component: RegistrationFormComponent,
  // The width the register dialog gives it.
  decorators: [
    componentWrapperDecorator(
      story => `<div style="max-width: 440px">${story}</div>`
    ),
  ],
};

export default meta;

/** The empty form on a server with password sign-in. */
export const Default: Story = {
  decorators: [storyApp({ mode: 'server', user: null })],
};

/** A name that somebody has already, with free ones to pick instead. */
export const UsernameTaken: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      api: {
        [CHECK_USERNAME]: {
          available: false,
          reason: UsernameAvailabilityReason.Taken,
          suggestions: ['imogen1', 'imogen_writes', 'imogen2026'],
        },
      },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.type(await canvas.findByTestId('username-input'), 'imogen');
    await userEvent.tab();
    await waitFor(() =>
      expect(canvas.getByTestId('username-error')).toBeVisible()
    );
    await expect(
      await canvas.findByTestId('username-suggestions')
    ).toBeVisible();
  },
};

/** What the password still needs shows beside it while typing. */
export const PasswordRules: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      api: { [CHECK_USERNAME]: available },
    }),
  ],
  play: async ({ canvas }) => {
    await userEvent.type(await canvas.findByTestId('username-input'), 'imogen');
    await userEvent.type(canvas.getByTestId('password-input'), 'Lantern');
    await waitFor(() =>
      expect(screen.getByText('At least one uppercase letter')).toBeVisible()
    );
  },
};

/** Every field with a mistake in it. */
export const Mistakes: Story = {
  decorators: [
    storyApp({ mode: 'server', user: null, features: { requireEmail: true } }),
  ],
  play: async ({ canvas }) => {
    await userEvent.type(await canvas.findByTestId('username-input'), 'im');
    await userEvent.type(canvas.getByTestId('email-input'), 'imogen@');
    await userEvent.type(canvas.getByTestId('password-input'), 'lantern');
    await userEvent.type(
      canvas.getByTestId('confirm-password-input'),
      'lamplight'
    );
    await userEvent.tab();
    await waitFor(() => expect(canvas.getByText(/do not match/)).toBeVisible());
  },
};

/** The account is being created. */
export const Submitting: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      api: { [CHECK_USERNAME]: available, [REGISTER]: API_PENDING },
    }),
  ],
  play: async ({ canvas }) => {
    await submit(canvas);
    await expect(await canvas.findByText('Creating account...')).toBeVisible();
  },
};

/** The server refuses the password for a reason the form can't know. */
export const PasswordRefused: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      api: {
        [CHECK_USERNAME]: available,
        [REGISTER]: new StoryResponse(400, {
          errors: {
            password: ['This password appears in a list of leaked passwords.'],
          },
        }),
      },
    }),
  ],
  play: async ({ canvas }) => {
    await submit(canvas);
    await expect(await canvas.findByText(/leaked passwords/)).toBeVisible();
  },
};

/** Without password sign-in, and with terms to agree to first. */
export const PasskeyAndTerms: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      features: {
        passwordLoginEnabled: false,
        hasPrivacyPolicy: true,
        hasTerms: true,
        requirePolicyAcceptance: true,
      },
    }),
  ],
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByTestId('passwordless-registration-notice')
    ).toBeVisible();
    await expect(await canvas.findByTestId('policy-acceptance')).toBeVisible();
  },
};
