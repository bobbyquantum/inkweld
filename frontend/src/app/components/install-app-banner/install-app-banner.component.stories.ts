import { inject, signal } from '@angular/core';
import {
  type InstallMode,
  PwaInstallService,
} from '@services/core/pwa-install.service';
import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';

import { storyApp } from '../../../testing/stories/story-app';
import { InstallAppBannerComponent } from './install-app-banner.component';

/** A browser that can install the app in the given way. */
const installable = (mode: InstallMode) =>
  storyApp({
    setup: () => {
      const pwa = inject(PwaInstallService);
      // How to install depends on the browser, which a story can't change
      Object.defineProperty(pwa, 'mode', { value: signal(mode) });
      pwa.dismissed.set(false);
    },
  });

const meta: Meta<InstallAppBannerComponent> = {
  title: 'Components/Install App Banner',
  component: InstallAppBannerComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [
    // The surface colours come from the home page
    componentWrapperDecorator(
      story => `
        <div style="padding-top: 24px; --s: var(--sys-surface);
                    --t1: var(--sys-on-surface);
                    --t2: var(--sys-on-surface-variant);
                    --b: var(--sys-outline-variant)">${story}</div>`
    ),
  ],
};

export default meta;
type Story = StoryObj<InstallAppBannerComponent>;

/** Browsers with an install dialog get a button that opens it. */
export const WithInstallButton: Story = {
  decorators: [installable('prompt')],
};

/**
 * On an iPhone the reader has to use the Share menu, and the app starts with an
 * empty storage of its own.
 */
export const OnIphone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [installable('ios')],
};
