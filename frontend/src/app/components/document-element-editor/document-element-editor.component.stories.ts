import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, userEvent, waitFor } from 'storybook/test';

import {
  projectTab,
  STORY_PROJECT_SLUG,
  STORY_USER,
  storyApp,
} from '../../../testing/stories/story-app';
import { DocumentElementEditorComponent } from './document-element-editor.component';

const documentId = (elementId: string) =>
  `${STORY_USER.username}:${STORY_PROJECT_SLUG}:${elementId}`;

/**
 * The text arrives from browser storage a moment after the editor, which stays
 * hidden until then.
 */
const waitForText =
  (text: RegExp): Story['play'] =>
  async ({ canvas }) => {
    const [found] = await canvas.findAllByText(text);
    await waitFor(() => expect(found).toBeVisible());
  };

const meta: Meta<DocumentElementEditorComponent> = {
  title: 'Project/Document Editor',
  component: DocumentElementEditorComponent,
  parameters: { layout: 'fullscreen' },
  decorators: [projectTab()],
  args: { tabsDisabled: true },
};

export default meta;
type Story = StoryObj<DocumentElementEditorComponent>;

/** A chapter with the toolbar above and the word count below. */
export const Chapter: Story = {
  decorators: [storyApp({ project: 'novel-demo' })],
  args: { documentId: documentId('doc-chapter-1') },
  play: waitForText(/night ferry for forty years/),
};

/**
 * The chapter on a small phone. Most of the toolbar moves into a menu, and
 * the reading time goes, so that the word count keeps to one line.
 */
export const Phone: Story = {
  ...Chapter,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async context => {
    await Chapter.play?.(context);
    const count = await context.canvas.findByText(/^[\d,]+ words$/);
    await expect(count.offsetHeight).toBeLessThan(20);
  },
};

/** A scene written as a conversation, one bubble per line. */
export const Conversation: Story = {
  decorators: [storyApp({ project: 'script-demo' })],
  args: { documentId: documentId('scene-1') },
  play: waitForText(/it's Ewan. You there/),
};

/** The same scene set as a screenplay page. */
export const Script: Story = {
  ...Conversation,
  play: async context => {
    await Conversation.play?.(context);
    const toggle = context.canvas.getByTestId('conversation-view-script');
    await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  },
};

/** Zen mode leaves only the text and a quiet word count. */
export const ZenMode: Story = {
  ...Chapter,
  args: { ...Chapter.args, zenMode: true },
};

/** A viewer can read and comment, but the editing tools are gone. */
export const ReadOnly: Story = {
  ...Chapter,
  decorators: [storyApp({ project: 'novel-demo', readOnly: true })],
};

/** The comments open beside the text, before anyone has left one. */
export const CommentsOpen: Story = {
  ...Chapter,
  play: async context => {
    await Chapter.play?.(context);
    await userEvent.click(context.canvas.getByTestId('toolbar-comments'));
    await expect(
      await context.canvas.findByTestId('comment-panel')
    ).toBeVisible();
  },
};
