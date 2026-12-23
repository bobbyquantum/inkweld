import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  CanvasFrameDialogComponent,
  type CanvasFrameDialogData,
} from './canvas-frame-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Canvas Frame',
};

export default meta;
type Story = StoryObj;

const frame = (data: CanvasFrameDialogData) =>
  dialogStory(CanvasFrameDialogComponent, { data, width: '420px' });

/** A new frame of any size. It is placed by the canvas, so no position. */
export const NewFrame: Story = frame({
  title: 'Custom frame',
  name: 'Frame 2',
  width: 1000,
  height: 1000,
});

/** An existing frame can also be moved. */
export const EditFrame: Story = frame({
  title: 'Edit frame',
  name: 'Book cover',
  width: 1600,
  height: 2560,
  x: -240,
  y: 120,
  confirmLabel: 'Save',
});

/** A frame needs a name. */
export const NameMissing: Story = {
  ...EditFrame,
  play: async () => {
    await userEvent.clear(await screen.findByRole('textbox'));
    await userEvent.tab();
    await waitFor(() =>
      expect(screen.getByText('Name is required')).toBeVisible()
    );
  },
};
