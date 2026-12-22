import { type Meta, type StoryObj } from '@storybook/angular-vite';

import {
  API_PENDING,
  apiError,
  type StoryRequest,
  type StoryRoutes,
} from '../../../../testing/stories/story-api';
import {
  storyApp,
  type StoryAppOptions,
} from '../../../../testing/stories/story-app';
import { AdminSettingsComponent } from './settings.component';

/** Answers the settings in `values`; the rest are unset. */
const configRoutes = (values: Record<string, string>): StoryRoutes => ({
  'GET /api/v1/admin/config/*': ({ url }: StoryRequest) => {
    const key = url.pathname.split('/').at(-1) ?? '';
    return key in values
      ? { key, value: values[key], source: 'database' }
      : apiError(404);
  },
});

const adminApp = (
  api: StoryRoutes,
  features: StoryAppOptions['features'] = {}
) => storyApp({ mode: 'server', user: { isAdmin: true }, api, features });

const meta: Meta<AdminSettingsComponent> = {
  title: 'Admin/Settings',
  component: AdminSettingsComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<AdminSettingsComponent>;

/** A new server: AI off, passkeys only, no email. */
export const NewServer: Story = {
  decorators: [
    adminApp(configRoutes({}), { aiKillSwitch: true, emailEnabled: false }),
  ],
};

/** Everything a running community has turned on and filled in. */
export const Configured: Story = {
  decorators: [
    adminApp(
      configRoutes({
        AI_KILL_SWITCH: 'false',
        USER_APPROVAL_REQUIRED: 'true',
        PASSWORD_LOGIN_ENABLED: 'true',
        PASSWORD_MIN_LENGTH: '12',
        PASSWORD_REQUIRE_SYMBOL: 'false',
        EMAIL_RECOVERY_ENABLED: 'true',
        REQUIRE_EMAIL: 'true',
        ALLOW_INKWELD_APP_CLIENT: 'true',
        SYNC_QUOTA_ENABLED: 'true',
        SYNC_QUOTA_DEFAULT_BYTES: String(2048 * 1024 * 1024),
        SITE_URL: 'https://write.lamplight.example',
        PRIVACY_POLICY_CONTENT:
          '## What we store\n\nYour username, your email address and what you write.',
        TERMS_OF_SERVICE_URL: 'https://lamplight.example/terms',
        REQUIRE_POLICY_ACCEPTANCE: 'true',
        CUSTOM_HEAD_HTML:
          '<script defer src="https://stats.lamplight.example/s.js"></script>',
        CONTENT_SECURITY_POLICY_MODE: 'report-only',
        CONTENT_SECURITY_POLICY_TRUSTED_SOURCES:
          'https://stats.lamplight.example',
      })
    ),
  ],
};

/** The kill switch is set in the server's environment and can't be changed. */
export const LockedKillSwitch: Story = {
  decorators: [
    adminApp(configRoutes({ AI_KILL_SWITCH: 'true' }), {
      aiKillSwitch: true,
      aiKillSwitchLockedByEnv: true,
    }),
  ],
};

/** The filled-in settings on a phone. */
export const Phone: Story = {
  ...Configured,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [adminApp({ 'GET /api/v1/admin/config/*': API_PENDING })],
};
