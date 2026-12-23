import { inject } from '@angular/core';
import { SettingsService } from '@services/core/settings.service';
import { AutoSnapshotService } from '@services/project/auto-snapshot.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { storyApp } from '../../../../../testing/stories/story-app';
import { ProjectSettingsComponent } from './project-settings.component';

const meta: Meta<ProjectSettingsComponent> = {
  title: 'Settings/Project',
  component: ProjectSettingsComponent,
};

export default meta;
type Story = StoryObj<ProjectSettingsComponent>;

/** As the app comes. */
export const Default: Story = { decorators: [storyApp()] };

/** Every switch the other way. */
export const Changed: Story = {
  decorators: [
    storyApp({
      setup: () => {
        const settings = inject(SettingsService);
        settings.setSetting('zenModeFullscreen', false);
        settings.setSetting('useTabsDesktop', false);
        settings.setZenTypewriterScrolling(true);
        settings.setZenFocusMode(true);
        inject(AutoSnapshotService).setEnabled(false);
      },
    }),
  ],
};
