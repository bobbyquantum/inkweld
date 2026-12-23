import { inject } from '@angular/core';
import { SettingsService } from '@services/core/settings.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { storyApp } from '../../../../../testing/stories/story-app';
import { AppearanceSettingsComponent } from './appearance-settings.component';

const meta: Meta<AppearanceSettingsComponent> = {
  title: 'Settings/Appearance',
  component: AppearanceSettingsComponent,
  decorators: [
    // The width it gets in the settings dialog
    componentWrapperDecorator(
      story => `<div style="max-width: 720px">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<AppearanceSettingsComponent>;

/** As the app comes: nothing to reset. */
export const Default: Story = { decorators: [storyApp()] };

/** The preview follows the chosen type, and the app is compact. */
export const Changed: Story = {
  decorators: [
    storyApp({
      setup: () => {
        const settings = inject(SettingsService);
        settings.setEditorAppearance({
          font: 'serif',
          fontSize: 20,
          lineHeight: 1.9,
          columnWidth: 'narrow',
          paragraphSpacing: 'none',
          firstLineIndent: true,
        });
        settings.setDenseLayout(true);
      },
    }),
  ],
};

/** The tab on a phone. */
export const Phone: Story = {
  ...Default,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
