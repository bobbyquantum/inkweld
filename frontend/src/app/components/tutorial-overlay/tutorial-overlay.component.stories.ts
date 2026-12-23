import { inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { NavigationEnd, Router } from '@angular/router';
import { TutorialService } from '@services/core/tutorial.service';
import {
  type Meta,
  moduleMetadata,
  type StoryObj,
} from '@storybook/angular-vite';
import { filter, take } from 'rxjs';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { TutorialOverlayComponent } from './tutorial-overlay.component';

/** Starts once the first page has opened, as going to a page ends a tour. */
const homeTour = () =>
  storyApp({
    setup: () => {
      const tutorial = inject(TutorialService);
      inject(Router)
        .events.pipe(
          filter(event => event instanceof NavigationEnd),
          take(1)
        )
        .subscribe(() => tutorial.start('home'));
    },
  });

const meta: Meta<TutorialOverlayComponent> = {
  title: 'Components/Tutorial Overlay',
  component: TutorialOverlayComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [moduleMetadata({ imports: [MatButtonModule] })],
  // The two things on the home page that its tour always points at.
  render: () => ({
    template: `
      <div style="display: flex; justify-content: space-between; padding: 24px">
        <button mat-flat-button data-testid="create-new-project-button">
          New project
        </button>
        <button mat-stroked-button data-testid="user-menu-button">Ada</button>
      </div>
      <app-tutorial-overlay />
    `,
  }),
};

export default meta;
type Story = StoryObj<TutorialOverlayComponent>;

/** A tour opens with a card in the middle of the page. */
export const Welcome: Story = {
  decorators: [homeTour()],
  play: async () => {
    await waitFor(() =>
      expect(screen.getByTestId('tutorial-card')).toBeVisible()
    );
  },
};

/** The next steps light up what they talk about. */
export const Spotlight: Story = {
  decorators: [homeTour()],
  play: async () => {
    await userEvent.click(await screen.findByTestId('tutorial-start-button'));
    await waitFor(() =>
      expect(screen.getByTestId('tutorial-highlight')).toBeVisible()
    );
  },
};

/** The last step, near the edge of a phone. */
export const Phone: Story = {
  globals: { viewport: { value: 'mobile2', isRotated: false } },
  decorators: [homeTour()],
  play: async () => {
    await userEvent.click(await screen.findByTestId('tutorial-start-button'));
    await userEvent.click(await screen.findByTestId('tutorial-next-button'));
    await expect(
      await screen.findByTestId('tutorial-step-counter')
    ).toHaveTextContent('2');
  },
};
