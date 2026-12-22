import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  TagEditorDialogComponent,
  type TagEditorDialogData,
} from './tag-editor-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Tag Editor',
};

export default meta;
type Story = StoryObj;

/** The dialog as the project tree and the media library open it. */
function tagEditor(data: TagEditorDialogData): Story {
  const story = dialogStory(TagEditorDialogComponent, {
    data,
    width: '450px',
    autoFocus: false,
  });
  return {
    ...story,
    decorators: [
      story.decorators ?? [],
      storyApp({ project: 'novel-demo' }),
    ].flat(),
  };
}

/** A character that already has a tag. */
export const Tagged: Story = tagEditor({
  elementId: 'char-ada',
  elementName: 'Ada',
});

/** Nothing tagged yet, on an element with a long name. */
export const Untagged: Story = tagEditor({
  elementId: 'untagged',
  elementName:
    'Chapter Fourteen, in which the lighthouse keeper finally answers the letter',
});

/** Typing narrows the list of the project's tags. */
export const Suggestions: Story = {
  ...Untagged,
  play: async () => {
    await userEvent.type(await screen.findByRole('combobox'), 're');
    await expect(
      await screen.findByRole('option', { name: /needs revision/i })
    ).toBeInTheDocument();
  },
};
