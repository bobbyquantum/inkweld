import { inject } from '@angular/core';
import { type ProjectSearchDialogData } from '@services/core/project-search.service';
import { TagService } from '@services/tag/tag.service';
import { type Meta, type StoryObj } from '@storybook/angular-vite';
import { expect, screen, userEvent, waitFor } from 'storybook/test';

import { type StoryAppOptions } from '../../../testing/stories/story-app';
import { dialogStory } from '../../../testing/stories/story-dialog';
import { ProjectSearchDialogComponent } from './project-search-dialog.component';

const meta: Meta = {
  title: 'Dialogs/Project Search',
};

export default meta;
type Story = StoryObj;

/** The dialog as `ProjectSearchService` opens it. */
const searchDialog = (
  data: ProjectSearchDialogData = {},
  app: StoryAppOptions = {}
): Story =>
  dialogStory(
    ProjectSearchDialogComponent,
    {
      data,
      width: '680px',
      maxWidth: '92vw',
      maxHeight: 'calc(var(--visual-viewport-height, 100vh) - 16px)',
      panelClass: 'project-search-dialog',
      autoFocus: 'dialog',
    },
    { project: 'novel-demo', ...app }
  );

/** Before anything is typed, every element is listed. */
export const Browse: Story = searchDialog();

/** Matches in the text, with the lines around them. */
export const Results: Story = {
  ...searchDialog(),
  play: async () => {
    await userEvent.type(await screen.findByRole('textbox'), 'ferry');
    // The match inside a snippet
    await waitFor(() =>
      expect(
        screen.getAllByText(/^ferry$/i, { selector: 'mark' })[0]
      ).toBeVisible()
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
  play: async () => {
    await waitFor(() =>
      expect(screen.getByTestId('clear-filters')).toBeVisible()
    );
  },
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

const TAG_COLORS = ['#C62828', '#F9A825', '#2E7D32', '#1565C0', '#212121'];

/** A project with far more tags than fit: the results still have room. */
export const ManyTags: Story = {
  ...searchDialog(
    { tagIds: ['protagonist'] },
    {
      setup: () => {
        const tags = inject(TagService);
        for (let i = 1; i <= 60; i++) {
          tags.createCustomTag({
            name: `Story thread ${i}`,
            icon: 'label',
            color: TAG_COLORS[i % TAG_COLORS.length],
          });
        }
      },
    }
  ),
  play: async () => {
    await screen.findByRole('button', { name: /Story thread 60/ });
    const results = screen.getByTestId('project-search-results');
    await waitFor(() => expect(results.clientHeight).toBeGreaterThan(180));
  },
};

/** The same project on a phone, where each kind of filter keeps to one row. */
export const ManyTagsPhone: Story = {
  ...ManyTags,
  globals: { viewport: { value: 'mobile2', isRotated: false } },
};

/** Looking for one of those tags on a phone. */
export const TagPickerPhone: Story = {
  ...ManyTagsPhone,
  play: async () => {
    await userEvent.click(await screen.findByTestId('find-tags'));
    await userEvent.type(screen.getByTestId('filter-picker-input'), '4');
    await expect(
      screen.getByRole('button', { name: /Story thread 14/ })
    ).toBeVisible();
  },
};
