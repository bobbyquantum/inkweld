import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, waitFor } from 'storybook/test';

import {
  projectTab,
  storyApp,
} from '../../../../../../testing/stories/story-app';
import {
  choice,
  novel,
  p,
  passage,
  say,
} from '../../../../../../vn-player/testing';
import { NovelPlayerComponent } from './novel-player.component';

const { story } = novel({
  harbour: [
    p('The last ferry left an hour ago.'),
    say('Mara', 'You made it.'),
    choice('Barely.', { target: 'late' }),
    choice('I said I would.', { target: 'promise' }),
    passage('late', 'Late'),
    say('Mara', 'You always do.'),
    passage('promise', 'A promise'),
    say('Mara', 'You did say that.'),
  ],
});

/** The player lives in a shadow root, which story queries don't look into. */
function inPlayer(root: HTMLElement, testId: string): Element | null {
  const host = root.querySelector('app-novel-player');
  return host?.shadowRoot?.querySelector(`[data-testid="${testId}"]`) ?? null;
}

const showing =
  (testId: string): Story['play'] =>
  async ({ canvasElement }) => {
    await waitFor(() =>
      expect(inPlayer(canvasElement, testId)).toBeInTheDocument()
    );
  };

const meta: Meta<NovelPlayerComponent> = {
  title: 'Project/Visual Novel/Player',
  component: NovelPlayerComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab(), storyApp()],
  args: { story },
};

export default meta;
type Story = StoryObj<NovelPlayerComponent>;

/** What a reader sees first. */
export const TitleScreen: Story = {
  play: showing('novel-start'),
};

/** Starting from a passage, as "Play" on the story map does. */
export const FromPassage: Story = {
  args: { startAt: { chapterId: 'harbour', passageId: 'late' } },
  play: showing('novel-line'),
};

/** The title screen on a phone. */
export const Phone: Story = {
  ...TitleScreen,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
