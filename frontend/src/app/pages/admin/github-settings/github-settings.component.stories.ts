import { inject } from '@angular/core';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { ThemeService } from '@themes/theme.service';
import { userEvent, within } from 'storybook/test';

import {
  API_PENDING,
  apiError,
  type StoryRequest,
  type StoryRoutes,
} from '../../../../testing/stories/story-api';
import { storyApp } from '../../../../testing/stories/story-app';
import { AdminGithubSettingsComponent } from './github-settings.component';

/** Answers the settings in `values`; the rest are unset. */
const configRoutes = (values: Record<string, string>): StoryRoutes => ({
  'GET /api/v1/admin/config/*': ({ url }: StoryRequest) => {
    const key = url.pathname.split('/').at(-1) ?? '';
    return key in values
      ? { key, value: values[key], source: 'database' }
      : apiError(404);
  },
});

/** The app registers its logo icons with the theme; keep the story's theme. */
function registerIcons(): void {
  const { className } = document.body;
  inject(ThemeService).initTheme();
  document.body.className = className;
}

const adminApp = (api: StoryRoutes) =>
  storyApp({
    mode: 'server',
    user: { isAdmin: true },
    api,
    setup: registerIcons,
  });

const meta: Meta<AdminGithubSettingsComponent> = {
  title: 'Admin/GitHub Settings',
  component: AdminGithubSettingsComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<AdminGithubSettingsComponent>;

/** The guide's first step. Sign-in can't be switched on before the others. */
export const NotConfigured: Story = {
  decorators: [adminApp(configRoutes({}))],
};

/** The first step, with its long callback address, on a phone. */
export const Phone: Story = {
  ...NotConfigured,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

const ENABLED = configRoutes({
  GITHUB_ENABLED: 'true',
  GITHUB_CLIENT_ID: 'Ov23liLamplight',
  GITHUB_CLIENT_SECRET: '********',
});

/** Set up and on: the saved credentials. */
export const Credentials: Story = {
  decorators: [adminApp(ENABLED)],
  play: async ({ canvasElement }) => {
    await userEvent.click(
      (await within(canvasElement).findAllByText(/^enter/i))[0]
    );
  },
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [adminApp({ 'GET /api/v1/admin/config/*': API_PENDING })],
};
