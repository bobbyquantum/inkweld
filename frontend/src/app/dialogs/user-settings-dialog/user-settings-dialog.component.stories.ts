import { type Meta, type StoryObj } from '@storybook/angular-vite';

import {
  storyApp,
  type StoryAppOptions,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  type SettingsCategory,
  UserSettingsDialogComponent,
} from './user-settings-dialog.component';

const meta: Meta = {
  title: 'Settings/User Settings',
};

export default meta;
type Story = StoryObj;

/** The dialog as the user menu opens it, on one of its tabs. */
function settingsDialog(
  selectedCategory: SettingsCategory,
  app: StoryAppOptions = {}
): Story {
  const story = dialogStory(UserSettingsDialogComponent, {
    data: { selectedCategory },
    width: '1000px',
    maxWidth: '90vw',
    maxHeight: '90vh',
    panelClass: 'user-settings-dialog-panel',
  });
  return {
    ...story,
    decorators: [story.decorators ?? [], storyApp(app)].flat(),
  };
}

/** On a server, where the account tab is longest. */
export const Server: Story = settingsDialog('account', {
  mode: 'server',
  api: {
    'GET /api/v1/users/me/storage': {
      enabled: false,
      usedBytes: 48_300_000,
      quotaBytes: 0,
      fraction: 0,
      overQuota: false,
      overSoftLimit: false,
      projects: [],
    },
    'GET /api/v1/auth/passkeys': { passkeys: [], rpId: 'inkweld.example' },
  },
});

/** A browser profile has no authorized apps. */
export const Browser: Story = settingsDialog('account');

/** Opened on another tab. */
export const AppearanceTab: Story = settingsDialog('appearance');

/** The tabs move to the top on a phone. */
export const Phone: Story = {
  ...settingsDialog('general'),
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
