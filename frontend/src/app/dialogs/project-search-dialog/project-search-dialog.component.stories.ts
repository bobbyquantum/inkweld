import { type ProjectSearchDialogData } from '@services/core/project-search.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { storyApp } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { ProjectSearchDialogComponent } from './project-search-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Project Search',
  decorators: [storyApp({ project: 'novel-demo' })],
};

export default meta;
type Story = StoryObj;

/** The dialog as `ProjectSearchService` opens it. */
const searchDialog = (data: ProjectSearchDialogData = {}): Story =>
  dialogStory(ProjectSearchDialogComponent, {
    data,
    width: '680px',
    maxWidth: '92vw',
    maxHeight: '85vh',
    panelClass: 'project-search-dialog',
    autoFocus: 'dialog',
  });

/** Before anything is typed, every element is listed. */
export const Browse: Story = searchDialog();

/** Matches in the text, with the lines around them. */
export const Results: Story = {
  ...searchDialog(),
  play: async () => {
    await userEvent.type(await screen.findByRole('textbox'), 'ferry');
    // The match inside a snippet
    await waitFor(
      () =>
        expect(
          screen.getAllByText(/^ferry$/i, { selector: 'mark' })[0]
        ).toBeVisible(),
      { timeout: 10_000 }
    );
  },
};

/** Nothing in the project matches. */
export const NoResults: Story = {
  ...searchDialog(),
  play: async () => {
    await userEvent.type(await screen.findByRole('textbox'), 'submarine');
    await screen.findByTestId('project-search-empty', undefined, {
      timeout: 10_000,
    });
  },
};

/** Opened from a tag: the filters are open with the tag chosen. */
export const Filters: Story = {
  ...searchDialog({ tagIds: ['protagonist'] }),
  play: async () => {
    await waitFor(() =>
      expect(screen.getByTestId('clear-filters')).toBeVisible()
    );
  },
};

/** The filters on a phone. */
export const FiltersPhone: Story = {
  ...Filters,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};
