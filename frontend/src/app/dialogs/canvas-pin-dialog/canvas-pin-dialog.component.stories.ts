import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  CanvasPinDialogComponent,
  type CanvasPinDialogData,
} from './canvas-pin-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Canvas Pin',
  decorators: [storyApp()],
};

export default meta;
type Story = StoryObj;

const pin = (data: CanvasPinDialogData) =>
  dialogStory(CanvasPinDialogComponent, { data, width: '420px' });

/** A new pin, not linked to anything yet. */
export const NewPin: Story = pin({
  title: 'Place Pin',
  label: 'New Pin',
  color: '#E53935',
});

/** A pin that opens a location of the project. */
export const LinkedPin: Story = pin({
  title: 'Edit Pin',
  label: 'Silverhollow',
  color: '#1E88E5',
  confirmLabel: 'Save',
  linkedElementId: 'loc-silverhollow',
  linkedElementName: 'Silverhollow',
});

/** Long names wrap or are cut off instead of widening the dialog. */
export const LongNames: Story = pin({
  title: 'Edit Pin',
  label: 'Where the old ferry road meets the drowned orchard',
  color: '#43A047',
  confirmLabel: 'Save',
  linkedElementId: 'loc-orchard',
  linkedElementName:
    'The Drowned Orchard and the Seven Standing Stones of Lower Lantern Reach',
});

/** A pin needs a label. */
export const LabelMissing: Story = {
  ...NewPin,
  play: async () => {
    await userEvent.clear(await screen.findByTestId('canvas-pin-label-input'));
    await userEvent.tab();
    await waitFor(() =>
      expect(screen.getByText('Label is required')).toBeVisible()
    );
  },
};
