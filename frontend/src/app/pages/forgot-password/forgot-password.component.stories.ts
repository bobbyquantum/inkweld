import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { API_PENDING, apiError } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { ForgotPasswordComponent } from './forgot-password.component';

const REQUEST = 'POST /api/v1/auth/forgot-password';

async function askForLink(canvasElement: HTMLElement): Promise<void> {
  const canvas = within(canvasElement);
  await userEvent.type(
    await canvas.findByTestId('forgot-email-input'),
    'ada@inkweld.example'
  );
  await userEvent.click(canvas.getByTestId('forgot-submit-button'));
}

const meta: Meta<ForgotPasswordComponent> = {
  title: 'Pages/Forgot Password',
  component: ForgotPasswordComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<ForgotPasswordComponent>;

/** Asks for the address to send the reset link to. */
export const Default: Story = {
  decorators: [storyApp({ mode: 'server', user: null })],
};

/** Leaving the field empty. */
export const EmailMissing: Story = {
  decorators: [storyApp({ mode: 'server', user: null })],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByTestId('forgot-email-input'));
    await userEvent.tab();
    await waitFor(() =>
      expect(canvasElement.querySelector('mat-error')).toBeVisible()
    );
  },
};

/** The request is on its way. */
export const Sending: Story = {
  decorators: [
    storyApp({ mode: 'server', user: null, api: { [REQUEST]: API_PENDING } }),
  ],
  play: async ({ canvasElement }) => {
    await askForLink(canvasElement);
    await expect(
      await within(canvasElement).findByRole('progressbar')
    ).toBeVisible();
  },
};

/** Says the same whether or not the address has an account. */
export const Sent: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      api: { [REQUEST]: { message: 'If the account exists, a link was sent' } },
    }),
  ],
  play: async ({ canvasElement }) => {
    await askForLink(canvasElement);
    await expect(
      await within(canvasElement).findByTestId('forgot-success')
    ).toBeVisible();
  },
};

/** The server could not send it. */
export const Failed: Story = {
  decorators: [
    storyApp({ mode: 'server', user: null, api: { [REQUEST]: apiError(500) } }),
  ],
  play: async ({ canvasElement }) => {
    await askForLink(canvasElement);
    await expect(
      await within(canvasElement).findByTestId('forgot-error')
    ).toBeVisible();
  },
};
