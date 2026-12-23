import { inject } from '@angular/core';
import { BackgroundService } from '@services/core/background.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import {
  API_PENDING,
  apiError,
  type StoryRequest,
  type StoryRoutes,
} from '../../../../testing/stories/story-api';
import { storyApp } from '../../../../testing/stories/story-app';
import { AdminAppearanceComponent } from './appearance.component';

/** Answers the settings in `values`; the rest are unset. */
const configRoutes = (values: Record<string, string>): StoryRoutes => ({
  'GET /api/v1/admin/config/*': ({ url }: StoryRequest) => {
    const key = url.pathname.split('/').at(-1) ?? '';
    return key in values
      ? { key, value: values[key], source: 'database' }
      : apiError(404);
  },
});

const adminApp = (api: StoryRoutes, setup?: () => void) =>
  storyApp({ mode: 'server', user: { isAdmin: true }, api, setup });

/** An uploaded picture needing no network: a dark sea under a low sun. */
const UPLOADED = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90">
    <rect width="160" height="90" fill="#d98b5f"/>
    <circle cx="112" cy="54" r="12" fill="#f6dcae"/>
    <rect y="56" width="160" height="34" fill="#1d2b3a"/>
  </svg>`
)}`;

const meta: Meta<AdminAppearanceComponent> = {
  title: 'Admin/Appearance',
  component: AdminAppearanceComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<AdminAppearanceComponent>;

/** The bundled background on both pages. */
export const Default: Story = { decorators: [adminApp(configRoutes({}))] };

/** An uploaded home background, which the login page shows as well. */
export const Uploaded: Story = {
  decorators: [
    adminApp(
      configRoutes({
        HOME_BACKGROUND_ASSET: 'home.webp',
        BACKGROUND_OVERLAY_OPACITY: '0.4',
        BACKGROUND_BLUR: '12',
        USER_BACKGROUND_UPLOAD_ENABLED: 'true',
      }),
      () =>
        inject(BackgroundService).appearance.set({
          login: { source: 'default', value: null },
          home: { source: 'asset', value: UPLOADED },
          overlayOpacity: 0.4,
          blur: 12,
          userBackgroundEnabled: true,
          userBackgroundUploadEnabled: true,
        })
    ),
  ],
};

/** Members may not pick a background, so uploads can't be allowed either. */
export const PersonalisationOff: Story = {
  decorators: [adminApp(configRoutes({ USER_BACKGROUND_ENABLED: 'false' }))],
};

/** The same cards on a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** Waiting for the server. */
export const Loading: Story = {
  decorators: [adminApp({ 'GET /api/v1/admin/config/*': API_PENDING })],
};
