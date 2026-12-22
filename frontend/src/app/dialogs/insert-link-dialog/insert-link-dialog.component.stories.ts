import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent } from 'storybook/test';

import { dialogStory } from '../../../testing/stories/story-dialog';
import {
  InsertLinkDialogComponent,
  type InsertLinkDialogData,
} from './insert-link-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Insert Link',
};

export default meta;
type Story = StoryObj;

const link = (data: InsertLinkDialogData) =>
  dialogStory(InsertLinkDialogComponent, {
    data,
    width: '420px',
    maxWidth: '95vw',
  });

/** Without a selection, the text of the link is asked for too. */
export const NewLink: Story = link({});

/** With text selected, that text becomes the link. */
export const FromSelection: Story = link({
  selectedText: 'the last ferry of the night',
});

/** An existing link can be changed or removed. */
export const EditLink: Story = link({
  selectedText:
    'a history of the river ferries, their captains, and the lanterns they carried between the two banks',
  existingHref: 'https://example.com/ferries',
});

/** An address without https:// isn't accepted. */
export const InvalidAddress: Story = {
  ...FromSelection,
  play: async () => {
    const url = await screen.findByTestId('link-url-input');
    await userEvent.clear(url);
    await userEvent.type(url, 'example.com/ferries');
    await userEvent.tab();
    await expect(await screen.findByText(/valid URL/i)).toBeInTheDocument();
  },
};
