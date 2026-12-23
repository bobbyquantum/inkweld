import { type SystemStats } from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { API_PENDING, apiError } from '../../../../testing/stories/story-api';
import { storyApp } from '../../../../testing/stories/story-app';
import { AdminSystemHealthComponent } from './system-health.component';

const HOUR = 60 * 60;

const STATS: SystemStats = {
  userCount: 48,
  projectCount: 173,
  pendingUserCount: 2,
  version: '1.0.0-beta.11',
  uptime: 12 * 24 * HOUR + 7 * HOUR + 1380,
  runtime: 'bun 1.3.4',
};

const withStats = (answer: unknown) =>
  storyApp({
    mode: 'server',
    user: { isAdmin: true },
    api: { 'GET /api/v1/admin/stats': answer },
  });

const meta: Meta<AdminSystemHealthComponent> = {
  title: 'Admin/System Health',
  component: AdminSystemHealthComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<AdminSystemHealthComponent>;

/** A server that has been up for twelve days. */
export const Default: Story = { decorators: [withStats(STATS)] };

/** The numbers on a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** Waiting for the server. */
export const Loading: Story = { decorators: [withStats(API_PENDING)] };

/** The numbers could not be loaded. */
export const LoadError: Story = { decorators: [withStats(apiError(500))] };
