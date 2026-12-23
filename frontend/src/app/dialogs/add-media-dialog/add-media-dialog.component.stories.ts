import { type Meta, type StoryObj } from '@storybook/angular-vite';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  AddMediaDialogComponent,
  type AddMediaDialogData,
} from './add-media-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Add Media',
};

export default meta;
type Story = StoryObj;

const addMedia = (data: AddMediaDialogData) =>
  dialogStory(AddMediaDialogComponent, {
    data,
    width: '480px',
    maxWidth: '95vw',
  });

/** On a server with image generation, both choices are open. */
export const Default: Story = addMedia({ canGenerate: true });

/** Without image generation, only an upload is possible. */
export const UploadOnly: Story = addMedia({
  canGenerate: false,
  generateTooltip:
    'Not connected to server. AI image generation is unavailable.',
});
