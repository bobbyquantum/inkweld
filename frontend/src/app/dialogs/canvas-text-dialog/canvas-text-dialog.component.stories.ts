import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  CanvasTextDialogComponent,
  type CanvasTextDialogData,
} from './canvas-text-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Canvas Text',
};

export default meta;
type Story = StoryObj;

const text = (data: CanvasTextDialogData) =>
  dialogStory(CanvasTextDialogComponent, { data, width: '450px' });

/** New text, with the settings of the text tool. */
export const NewText: Story = text({
  title: 'Add Text',
  text: 'Text',
  color: '#333333',
  fontFamily: 'Arial',
  fontStyle: 'normal',
  fontSize: 24,
});

/** The title on a cover, with its own font and spacing. */
export const EditText: Story = text({
  title: 'Edit Text',
  text: 'The Lantern Ferry\nA novel of the river towns',
  color: '#1A237E',
  confirmLabel: 'Save',
  fontFamily: 'Cinzel',
  fontStyle: 'bold italic',
  fontSize: 96,
  lineHeight: 1.4,
  letterSpacing: 6,
});

/** The fonts to choose from, each shown in its own letters. */
export const FontList: Story = {
  ...EditText,
  play: async () => {
    const [font] = await screen.findAllByRole('combobox');
    await userEvent.click(font);
    await expect(
      await screen.findByRole('option', { name: 'Georgia' })
    ).toBeInTheDocument();
  },
};

/** Text can't be left empty. */
export const TextMissing: Story = {
  ...EditText,
  play: async () => {
    await userEvent.clear(await screen.findByTestId('canvas-text-input'));
    await userEvent.tab();
    await waitFor(() =>
      expect(screen.getByText('Text is required')).toBeVisible()
    );
  },
};

/** On a phone. */
export const Phone: Story = {
  ...EditText,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
