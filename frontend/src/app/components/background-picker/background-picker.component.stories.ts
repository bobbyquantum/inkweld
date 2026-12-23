import { inject } from '@angular/core';
import {
  type AppearanceConfig,
  type BackgroundPreference,
  BackgroundService,
} from '@services/core/background.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, userEvent } from 'storybook/test';

import { API_PENDING } from '../../../testing/stories/story-api';
import { storyApp } from '../../../testing/stories/story-app';
import { BackgroundPickerComponent } from './background-picker.component';

const appearance: AppearanceConfig = {
  login: { source: 'default', value: null },
  home: { source: 'default', value: null },
  overlayOpacity: null,
  blur: 0,
  userBackgroundEnabled: true,
  userBackgroundUploadEnabled: true,
};

/** A server where the admin allows personal backgrounds. */
const onServer = (background: BackgroundPreference, hasUpload: boolean) =>
  storyApp({
    mode: 'server',
    api: {
      'GET /api/v1/appearance/config': appearance,
      'GET /api/v1/appearance/preference': { background, hasUpload },
      'PUT /api/v1/appearance/preference': API_PENDING,
    },
    // The image is a plain CSS url(), which the mocked server can't answer
    setup: () => {
      inject(BackgroundService).userBackgroundUrl = () =>
        'assets/project-templates/worldbuilding-demo/media/thornwood.jpg';
    },
  });

const meta: Meta<BackgroundPickerComponent> = {
  title: 'Settings/Background Picker',
  component: BackgroundPickerComponent,
  decorators: [
    // The width it gets in the settings dialog
    componentWrapperDecorator(
      story => `<div style="max-width: 520px">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<BackgroundPickerComponent>;

/** In a browser-only profile there is nowhere to upload an image to. */
export const PresetsOnly: Story = { decorators: [storyApp()] };

/** A server that takes uploads, before the first one. */
export const CanUpload: Story = {
  decorators: [onServer({ kind: 'preset', presetId: 'forest' }, false)],
};

/** An uploaded image in use. */
export const OwnImage: Story = {
  decorators: [onServer({ kind: 'upload' }, true)],
};

/** Everything is held while a choice is being saved. */
export const Saving: Story = {
  decorators: [onServer({ kind: 'default' }, true)],
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByRole('radio', { name: 'Dusk' }));
    await expect(await canvas.findByRole('progressbar')).toBeVisible();
    await expect(canvas.getByRole('radio', { name: 'Dusk' })).toBeDisabled();
  },
};
