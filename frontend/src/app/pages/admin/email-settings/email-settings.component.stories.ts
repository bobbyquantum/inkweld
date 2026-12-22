import { type TestEmailResponse } from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent, within } from 'storybook/test';

import {
  API_PENDING,
  apiError,
  type StoryRequest,
  type StoryRoutes,
} from '../../../../testing/stories/story-api';
import { storyApp } from '../../../../testing/stories/story-app';
import { AdminEmailSettingsComponent } from './email-settings.component';

/** Answers the settings in `values`; the rest are unset. */
const configRoutes = (values: Record<string, string>): StoryRoutes => ({
  'GET /api/v1/admin/config/*': ({ url }: StoryRequest) => {
    const key = url.pathname.split('/').at(-1) ?? '';
    return key in values
      ? { key, value: values[key], source: 'database' }
      : apiError(404);
  },
});

const SMTP: Record<string, string> = {
  EMAIL_ENABLED: 'true',
  EMAIL_HOST: 'smtp.lamplight.example',
  EMAIL_PORT: '465',
  EMAIL_ENCRYPTION: 'tls',
  EMAIL_USERNAME: 'inkweld',
  EMAIL_FROM: 'desk@lamplight.example',
  EMAIL_FROM_NAME: 'The Lamplight Writers',
};

const adminApp = (api: StoryRoutes) =>
  storyApp({ mode: 'server', user: { isAdmin: true }, api });

/** Press "Send test email" and wait for its outcome. */
async function sendTest(canvasElement: HTMLElement): Promise<HTMLElement> {
  const canvas = within(canvasElement);
  await userEvent.click(await canvas.findByTestId('send-test-email-button'));
  return canvas.findByTestId('test-email-result');
}

const meta: Meta<AdminEmailSettingsComponent> = {
  title: 'Admin/Email Settings',
  component: AdminEmailSettingsComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<AdminEmailSettingsComponent>;

/** A working mail server. The password is never sent back to the page. */
export const Configured: Story = { decorators: [adminApp(configRoutes(SMTP))] };

/** The same form on a phone. */
export const Phone: Story = {
  ...Configured,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** Nothing set up yet, so there is nothing to test. */
export const NotConfigured: Story = {
  decorators: [adminApp(configRoutes({}))],
};

/** The test email went out. */
export const TestSent: Story = {
  decorators: [
    adminApp({
      ...configRoutes(SMTP),
      'POST /api/v1/admin/email/test': {
        success: true,
        message: 'Test email sent to ada@inkweld.example',
      } satisfies TestEmailResponse,
    }),
  ],
  play: async ({ canvasElement }) => {
    await expect(await sendTest(canvasElement)).toHaveClass('success');
  },
};

/** The mail server refused the login. */
export const TestFailed: Story = {
  decorators: [
    adminApp({
      ...configRoutes(SMTP),
      'POST /api/v1/admin/email/test': {
        success: false,
        message:
          'SMTP error: 535 5.7.8 Authentication failed: username or password not accepted',
      } satisfies TestEmailResponse,
    }),
  ],
  play: async ({ canvasElement }) => {
    await expect(await sendTest(canvasElement)).toHaveClass('failure');
  },
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [adminApp({ 'GET /api/v1/admin/config/*': API_PENDING })],
};
