import { ElementType } from '@inkweld/index';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import {
  storyApp,
  type StoryProject,
} from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  TagPickerDialogComponent,
  type TagPickerDialogData,
} from './tag-picker-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Tag Picker',
};

export default meta;
type Story = StoryObj;

/** The dialog as the Media tab opens it for one image. */
function tagPicker(
  data: TagPickerDialogData = {
    title: 'Add Tags',
    subtitle: 'Choose what appears in “harbour-at-dawn.png”',
  },
  project: StoryProject = 'worldbuilding-demo'
): Story {
  const story = dialogStory(TagPickerDialogComponent, {
    data,
    width: '500px',
  });
  return {
    ...story,
    decorators: [story.decorators ?? [], storyApp({ project })].flat(),
  };
}

/** The project's tags first, then every element. */
export const Default: Story = tagPicker();

/** Two choices made. */
export const Selected: Story = {
  ...tagPicker(),
  play: async () => {
    const items = await screen.findAllByRole('option');
    await userEvent.click(items[0]);
    await userEvent.click(items[1]);
    await expect(items[1]).toHaveAttribute('aria-selected', 'true');
  },
};

/** The search finds nothing. */
export const NoMatch: Story = {
  ...tagPicker(),
  play: async () => {
    await userEvent.type(
      await screen.findByTestId('tag-picker-search'),
      'sea monster'
    );
    await expect(await screen.findByText(/sea monster/)).toBeInTheDocument();
  },
};

/** A project that has nothing to choose from. */
export const Empty: Story = tagPicker(
  { title: 'Add Tag Filter', excludeElementTypes: [ElementType.Item] },
  'empty'
);

/** The list on a phone. */
export const Phone: Story = {
  ...tagPicker(),
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
