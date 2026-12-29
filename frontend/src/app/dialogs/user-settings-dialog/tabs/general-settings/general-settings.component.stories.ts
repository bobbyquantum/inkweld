import { inject } from '@angular/core';
import { type PublicOAuthSession } from '@inkweld/index';
import { PwaInstallService } from '@services/core/pwa-install.service';
import { SettingsService } from '@services/core/settings.service';
import { TutorialService } from '@services/core/tutorial.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, fn, userEvent } from 'storybook/test';

import { storyApp } from '../../../../../testing/stories/story-app';
import { GeneralSettingsComponent } from './general-settings.component';

const connectedApp = (name: string): PublicOAuthSession => ({
  id: `session-${name}`,
  client: { id: name, name, logoUri: null },
  createdAt: Date.parse('2026-01-18T09:20:00Z'),
  lastUsedAt: Date.parse('2026-03-01T19:05:00Z'),
  projectCount: 2,
});

const meta: Meta<GeneralSettingsComponent> = {
  title: 'Settings/General',
  component: GeneralSettingsComponent,
  decorators: [
    // The width it gets in the settings dialog
    componentWrapperDecorator(
      story => `<div style="max-width: 720px">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<GeneralSettingsComponent>;

/** A browser that can't install the app. */
export const Default: Story = { decorators: [storyApp()] };

/** The browser offers to install the app; tours are off. */
export const Installable: Story = {
  decorators: [
    storyApp({
      setup: () => {
        inject(PwaInstallService).initialize();
        globalThis.dispatchEvent(
          new Event('beforeinstallprompt', { cancelable: true })
        );
        inject(TutorialService).setToursEnabled(false);
        inject(SettingsService).setMarkdownShortcuts(false);
      },
    }),
  ],
};

/** "No AI" on a server, while an AI app still has access to projects. */
export const ConnectedApp: Story = {
  args: { showApps: fn() },
  decorators: [
    storyApp({
      mode: 'server',
      api: { 'GET /oauth/sessions': [connectedApp('Margin Outliner')] },
    }),
  ],
  play: async ({ args, canvas }) => {
    await canvas.findByText(/^Margin Outliner is still connected/);
    await userEvent.click(
      canvas.getByRole('button', { name: 'Show Authorized Apps' })
    );
    await expect(args.showApps).toHaveBeenCalled();
  },
};

/** The same with several of them. */
export const ConnectedApps: Story = {
  decorators: [
    storyApp({
      mode: 'server',
      api: {
        'GET /oauth/sessions': [
          connectedApp('Margin Outliner'),
          connectedApp('Night Desk'),
        ],
      },
    }),
  ],
  play: async ({ canvas }) => {
    await canvas.findByText(/^2 AI apps are still connected/);
  },
};

/** The app is installed already. */
export const Installed: Story = {
  decorators: [
    storyApp({ setup: () => inject(PwaInstallService).installed.set(true) }),
  ],
};
