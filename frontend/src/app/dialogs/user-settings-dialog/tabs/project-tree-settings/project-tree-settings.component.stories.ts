import { inject } from '@angular/core';
import { SettingsService } from '@services/core/settings.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { storyApp } from '../../../../../testing/stories/story-app';
import { ProjectTreeSettingsComponent } from './project-tree-settings.component';

const meta: Meta<ProjectTreeSettingsComponent> = {
  title: 'Settings/Project Tree',
  component: ProjectTreeSettingsComponent,
};

export default meta;
type Story = StoryObj<ProjectTreeSettingsComponent>;

/** As the app comes. */
export const Default: Story = { decorators: [storyApp()] };

/** Every switch the other way. */
export const Changed: Story = {
  decorators: [
    storyApp({
      setup: () => {
        const settings = inject(SettingsService);
        settings.setSetting('confirmElementMoves', false);
        settings.setShowBreadcrumbs(false);
        settings.setFolderClickOpens(true);
      },
    }),
  ],
};
