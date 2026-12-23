import { inject } from '@angular/core';
import { PwaInstallService } from '@services/core/pwa-install.service';
import { SettingsService } from '@services/core/settings.service';
import { TutorialService } from '@services/core/tutorial.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { storyApp } from '../../../../../testing/stories/story-app';
import { GeneralSettingsComponent } from './general-settings.component';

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

/** The app is installed already. */
export const Installed: Story = {
  decorators: [
    storyApp({ setup: () => inject(PwaInstallService).installed.set(true) }),
  ],
};
