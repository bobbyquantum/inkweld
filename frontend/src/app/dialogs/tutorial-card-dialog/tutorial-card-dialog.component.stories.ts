import { inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { TutorialService } from '@services/core/tutorial.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { filter, take } from 'rxjs';

import { storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  TutorialCardDialogComponent,
  type TutorialCardDialogData,
} from './tutorial-card-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Tutorial Card',
};

export default meta;
type Story = StoryObj;

/** The card as the tour's overlay opens it, `steps` steps into the tour. */
function tutorialCard(steps: number, anchor: DOMRect | null = null): Story {
  const data: TutorialCardDialogData = { anchorRect: signal(anchor) };
  const story = dialogStory(TutorialCardDialogComponent, {
    data,
    hasBackdrop: false,
    closeOnNavigation: false,
    panelClass: 'tutorial-card-dialog',
    ariaModal: true,
  });
  return {
    ...story,
    decorators: [
      story.decorators ?? [],
      storyApp({
        setup: () => {
          const tutorial = inject(TutorialService);
          // Any navigation ends a tour, so start after the page's first one
          inject(Router)
            .events.pipe(
              filter(event => event instanceof NavigationEnd),
              take(1)
            )
            .subscribe(() => {
              tutorial.start('home');
              for (let step = 0; step < steps; step++) tutorial.next();
            });
        },
      }),
    ].flat(),
  };
}

/** The offer of a tour, on a first visit to the home page. */
export const Intro: Story = tutorialCard(0);

/** A step placed next to the button it explains. */
export const BesideAnchor: Story = tutorialCard(
  1,
  new DOMRect(40, 80, 180, 40)
);

/** The last step ends the tour. */
export const LastStep: Story = tutorialCard(2);

/** The offer on a phone. */
export const Phone: Story = {
  ...Intro,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
