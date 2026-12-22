import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent, within } from 'storybook/test';

import { apiError } from '../../../testing/stories/story-api';
import {
  storyApp,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { ResetPasswordComponent } from './reset-password.component';

const REQUEST = 'POST /api/v1/auth/reset-password';
const GOOD_PASSWORD = 'Lamplight-7-Harbour';

/** The page opened from the link in the email. */
const openedLink = (options: StoryAppOptions = {}) =>
  storyApp({
    mode: 'server',
    user: null,
    route: { queryParams: { token: 'story-token' } },
    ...options,
  });

async function fillIn(
  canvasElement: HTMLElement,
  password: string,
  repeated: string
): Promise<void> {
  const canvas = within(canvasElement);
  await userEvent.type(
    await canvas.findByTestId('new-password-input'),
    password
  );
  await userEvent.type(canvas.getByTestId('confirm-password-input'), repeated);
}

const meta: Meta<ResetPasswordComponent> = {
  title: 'Pages/Reset Password',
  component: ResetPasswordComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<ResetPasswordComponent>;

/** The server's password rules, none met yet. */
export const Default: Story = { decorators: [openedLink()] };

/** Some rules met, and the second password differs from the first. */
export const Mismatch: Story = {
  decorators: [openedLink()],
  play: async ({ canvasElement }) => {
    await fillIn(canvasElement, 'Lamplight', 'Lamplite');
    await expect(
      await within(canvasElement).findByTestId('password-validation-error')
    ).toBeVisible();
  },
};

/** A server that only asks for length. */
export const LengthOnly: Story = {
  decorators: [
    openedLink({
      features: {
        passwordPolicy: {
          minLength: 14,
          requireUppercase: false,
          requireLowercase: false,
          requireNumber: false,
          requireSymbol: false,
        },
      },
    }),
  ],
};

/** The link was already used, or is too old. */
export const Expired: Story = {
  decorators: [
    openedLink({
      api: { [REQUEST]: apiError(400, 'Invalid or expired reset token') },
    }),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await fillIn(canvasElement, GOOD_PASSWORD, GOOD_PASSWORD);
    await userEvent.click(canvas.getByTestId('reset-submit-button'));
    await expect(await canvas.findByTestId('reset-error')).toBeVisible();
  },
};

/** The password is changed. */
export const Done: Story = {
  decorators: [
    openedLink({ api: { [REQUEST]: { message: 'Password updated' } } }),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await fillIn(canvasElement, GOOD_PASSWORD, GOOD_PASSWORD);
    await userEvent.click(canvas.getByTestId('reset-submit-button'));
    await expect(await canvas.findByTestId('reset-success')).toBeVisible();
  },
};

/** The address has lost its token, as when a mail app cuts the link short. */
export const BrokenLink: Story = {
  decorators: [storyApp({ mode: 'server', user: null })],
};
