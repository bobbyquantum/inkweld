import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent, within } from 'storybook/test';

import { apiError } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { RecoverPasskeyComponent } from './recover-passkey.component';

const REQUEST = 'POST /api/v1/auth/passkey-recovery/request';

async function askForLink(canvasElement: HTMLElement): Promise<void> {
  const canvas = within(canvasElement);
  await userEvent.type(
    await canvas.findByTestId('recover-email-input'),
    'ada@inkweld.example'
  );
  await userEvent.click(canvas.getByTestId('recover-submit-button'));
}

const meta: Meta<RecoverPasskeyComponent> = {
  title: 'Pages/Recover Passkey',
  component: RecoverPasskeyComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<RecoverPasskeyComponent>;

/** Asks for the address to send the recovery link to. */
export const Default: Story = {
  decorators: [storyApp({ mode: 'server', user: null })],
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
      await within(canvasElement).findByTestId('recover-success')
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
      await within(canvasElement).findByTestId('recover-error')
    ).toBeVisible();
  },
};

/** An old bookmark on a server that has turned recovery by email off. */
export const TurnedOff: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      user: null,
      features: { emailRecoveryEnabled: false },
    }),
  ],
};
