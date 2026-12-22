import {
  PublishingPhase,
  type PublishingProgress,
  PublishService,
} from '@services/publish';
import {
  applicationConfig,
  type Meta,
  type StoryObj,
} from '@storybook/angular-vite';
import { BehaviorSubject } from 'rxjs';

import { dialogStory } from '../../../testing/stories/story-dialog';
import { PublishingProgressDialogComponent } from './publishing-progress-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Publishing Progress',
};

export default meta;
type Story = StoryObj;

/**
 * The dialog held at one moment of a publish. Publishing a demo project takes
 * milliseconds, so the service is replaced by one that stays at `progress`.
 */
function publishingAt(progress: PublishingProgress): Story {
  const story = dialogStory(PublishingProgressDialogComponent, {
    data: { planId: 'plan-reader-copy' },
  });
  const publishService: Pick<
    PublishService,
    'progress$' | 'currentProgress' | 'publish' | 'cancel'
  > = {
    progress$: new BehaviorSubject(progress),
    currentProgress: progress,
    publish: () => new Promise(() => undefined),
    cancel: () => undefined,
  };
  return {
    ...story,
    decorators: [
      story.decorators ?? [],
      applicationConfig({
        providers: [{ provide: PublishService, useValue: publishService }],
      }),
    ].flat(),
  };
}

/** Fetching documents that aren't on this device yet. */
export const Syncing: Story = publishingAt({
  phase: PublishingPhase.SYNCING,
  overallProgress: 18,
  message: 'Syncing documents...',
  detail: 'Synced 4 of 12 documents',
  subPhase: {
    type: 'sync',
    phase: 'syncing',
    progress: 33,
    totalItems: 12,
    completedItems: 4,
    currentItem: 'The Far Landing',
  },
  cancellable: true,
});

/** Writing the chapters into the file. */
export const Generating: Story = publishingAt({
  phase: PublishingPhase.GENERATING,
  overallProgress: 64,
  message: 'Generating EPUB...',
  subPhase: {
    type: 'generate',
    phase: 'processing',
    progress: 58,
    totalItems: 12,
    completedItems: 7,
    currentItem: 'Low Water',
  },
  cancellable: true,
});

/** The file is ready. */
export const Complete: Story = publishingAt({
  phase: PublishingPhase.COMPLETE,
  overallProgress: 100,
  message: 'Publishing complete!',
  detail: 'the-last-ferry.epub (474.8 KB)',
  cancellable: false,
});

/** Something went wrong; the reason stays on screen. */
export const Failed: Story = publishingAt({
  phase: PublishingPhase.ERROR,
  overallProgress: 40,
  message: 'Publishing failed',
  error: 'The cover image "harbour-at-dusk.jpg" could not be read.',
  cancellable: false,
});
