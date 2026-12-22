import { inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { type SystemStats } from '@inkweld/index';
import {
  applicationConfig,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { ThemeService } from '@themes/theme.service';
import { expect, userEvent, within } from 'storybook/test';

import {
  provideStoryApp,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { StoryBlankPageComponent } from '../../../testing/stories/story-blank-page';
import { AdminComponent } from './admin.component';
import { AdminSystemHealthComponent } from './system-health/system-health.component';

const STATS: SystemStats = {
  userCount: 48,
  projectCount: 173,
  pendingUserCount: 2,
  version: '1.0.0-beta.11',
  uptime: 1_063_380,
  runtime: 'bun 1.3.4',
};

/** The app registers its logo icons with the theme; keep the story's theme. */
function registerIcons(): void {
  const { className } = document.body;
  inject(ThemeService).initTheme();
  document.body.className = className;
}

/** The admin area at one of its sections. */
const adminArea = (options: StoryAppOptions = {}) =>
  applicationConfig({
    providers: [
      ...provideStoryApp({
        mode: 'server',
        user: { isAdmin: true },
        api: {
          'GET /api/v1/announcements/unread-count': { count: 0 },
          'GET /api/v1/admin/stats': STATS,
        },
        setup: () => {
          registerIcons();
          inject(Router).resetConfig([
            { path: 'system-health', component: AdminSystemHealthComponent },
            { path: '**', component: StoryBlankPageComponent },
          ]);
        },
        ...options,
      }),
      // The links and the open section need the real route.
      {
        provide: ActivatedRoute,
        useFactory: (router: Router) => router.routerState.root,
        deps: [Router],
      },
    ],
  });

async function openSystemHealth(canvasElement: HTMLElement): Promise<void> {
  const canvas = within(canvasElement);
  await userEvent.click(await canvas.findByTestId('admin-nav-system-health'));
  await expect(await canvas.findByText('48')).toBeVisible();
}

const meta: Meta<AdminComponent> = {
  title: 'Admin/Shell',
  component: AdminComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<AdminComponent>;

/** The sections of the admin area, with one open. */
export const Default: Story = {
  decorators: [adminArea()],
  play: ({ canvasElement }) => openSystemHealth(canvasElement),
};

/** With the AI kill switch on, the AI sections are gone. */
export const AiSwitchedOff: Story = {
  decorators: [adminArea({ features: { aiKillSwitch: true } })],
};

/** The section list and an open section on a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
