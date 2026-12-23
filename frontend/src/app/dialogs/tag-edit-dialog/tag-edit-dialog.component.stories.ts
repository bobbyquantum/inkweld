import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  TagEditDialogComponent,
  type TagEditDialogData,
} from './tag-edit-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Tag Edit',
};

export default meta;
type Story = StoryObj;

/** The dialog as the project's Tags tab opens it. */
const tagDialog = (data: TagEditDialogData): Story =>
  dialogStory(TagEditDialogComponent, { data, width: '500px' });

/** A new tag: nothing to create until it has a name. */
export const New: Story = tagDialog({ isNew: true });

/** An existing tag with its colour and icon chosen. */
export const Edit: Story = tagDialog({
  isNew: false,
  tag: {
    id: 'needs-revision',
    name: 'Needs revision',
    icon: 'flag',
    color: '#FF8C00',
    description: 'Come back to this after the first draft',
  },
});

/** A long name in the preview, with a colour that isn't in the palette. */
export const LongName: Story = tagDialog({
  isNew: false,
  tag: {
    id: 'unreliable',
    name: 'Told by an unreliable narrator who was not in the room',
    icon: 'psychology',
    color: '#F4D35E',
  },
});

/** The dialog on a phone. */
export const Phone: Story = {
  ...New,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
