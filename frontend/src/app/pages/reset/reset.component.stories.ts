import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, spyOn, userEvent, within } from 'storybook/test';

import { ResetComponent } from './reset.component';

const meta: Meta<ResetComponent> = {
  title: 'Pages/Reset',
  component: ResetComponent,
  parameters: { layout: 'fullscreen' },
};

export default meta;
type Story = StoryObj<ResetComponent>;

/** Asks before deleting everything this browser holds. */
export const Default: Story = {};

/**
 * While the data is being deleted. The deletion itself is held at its first
 * step, so the story never touches this browser's storage.
 */
export const Clearing: Story = {
  beforeEach: () => {
    const databases = spyOn(indexedDB, 'databases').mockReturnValue(
      new Promise(() => undefined)
    );
    return () => databases.mockRestore();
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByTestId('clear-data-button'));
    await expect(await canvas.findByRole('progressbar')).toBeVisible();
  },
};

/** The browser refused to delete a database, so nothing else was cleared. */
export const Failed: Story = {
  beforeEach: () => {
    const databases = spyOn(indexedDB, 'databases').mockRejectedValue(
      new Error('Not supported')
    );
    const deleteDatabase = spyOn(
      indexedDB,
      'deleteDatabase'
    ).mockImplementation(() => {
      throw new Error('Failed to delete database: inkweld-media');
    });
    return () => {
      databases.mockRestore();
      deleteDatabase.mockRestore();
    };
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const clear = await canvas.findByTestId('clear-data-button');
    await userEvent.click(clear);
    await expect(
      await canvas.findByText(/something went wrong|error/i)
    ).toBeVisible();
  },
};
