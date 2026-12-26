import {
  componentWrapperDecorator,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { expect, waitFor } from 'storybook/test';

import { AnimatedBackdropComponent } from './animated-backdrop.component';

const meta: Meta<AnimatedBackdropComponent> = {
  title: 'Layout/Animated Backdrop',
  component: AnimatedBackdropComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [
    componentWrapperDecorator(
      story =>
        `<div style="position: relative; isolation: isolate; height: 100dvh">${story}</div>`
    ),
  ],
  play: async ({ canvas }) => {
    const host = canvas.getByTestId('animated-backdrop');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await expect(host.shadowRoot?.childElementCount).toBe(0);
      return;
    }
    await waitFor(() =>
      expect(host.shadowRoot?.querySelector('svg')).not.toBeNull()
    );
  },
};

export default meta;
type Story = StoryObj<AnimatedBackdropComponent>;

const scene = (id: string): Story => ({
  args: { scene: `assets/backgrounds/${id}.svg` },
});

/** A beam engine and gears that mesh, in front of an ember sky. */
export const Foundry = scene('foundry');

/** A turning lamp over a rolling sea. */
export const Lighthouse = scene('lighthouse');

/** Brass planets on a star chart. */
export const Orrery = scene('orrery');

/** Mist between the ridges at sunrise. */
export const Highlands = scene('highlands');

/** Slow ribbons of ink. */
export const Ink = scene('ink');
