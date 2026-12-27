/**
 * Project-wide Search Feature Tests - Local Mode
 *
 * Tests that verify the project-wide full-text search functionality
 * (Cmd/Ctrl + Shift + F) works correctly for finding content across
 * all documents in a project.
 *
 * One test, so the project and its documents are only set up once.
 */
import { type Page } from '@playwright/test';

import { pressShortcut } from '../common';
import { openProjectFromGrid } from '../common/test-helpers';
import { expect, test } from './fixtures';
/**
 * Open the fixture project (idempotent).
 */
async function openProject(page: Page): Promise<void> {
  if (await page.getByTestId('project-card').first().isVisible()) {
    await openProjectFromGrid(page);
  }
  await expect(page.getByTestId('project-tree')).toBeVisible();
}

/**
 * Create a document with the given name and fill its editor with body text.
 */
async function createDocumentWithContent(
  page: Page,
  name: string,
  body: string
): Promise<void> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-item').click();

  const dialogInput = page.getByTestId('element-name-input');
  await dialogInput.waitFor({ state: 'visible' });
  await dialogInput.fill(name);
  await page.getByTestId('create-element-button').click();

  const editor = page.locator('.ProseMirror').first();
  await editor.click();
  await editor.fill(body);
  // The content must be applied to the document (persisted on disconnect).
  await expect(editor).toContainText(body);
}

test.describe('Project Search', () => {
  test('opens in a project only; finds content, arrow keys, click opens the result', async ({
    localPageWithProject: page,
  }) => {
    const dialog = page.getByTestId('project-search-dialog');
    const input = page.getByTestId('project-search-input');
    const results = page.getByTestId('project-search-results');

    await test.step('the shortcut does nothing on the projects list', async () => {
      await pressShortcut(page, 'Shift+f');
      await expect(dialog).not.toBeVisible();
    });

    await openProject(page);

    await test.step('toolbar button opens the dialog', async () => {
      const searchButton = page.getByTestId('toolbar-project-search-button');
      await expect(searchButton).toBeVisible();
      await searchButton.click();
      await expect(dialog).toBeVisible();
    });

    await test.step('search input is focused on open', async () => {
      await expect(page.getByTestId('project-search-input')).toBeFocused();
    });

    await test.step('Escape closes the dialog', async () => {
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
    });

    await test.step('Cmd/Ctrl+Shift+F shortcut also opens the dialog', async () => {
      await pressShortcut(page, 'Shift+f');
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
    });

    // Seed three documents with distinct keywords for the steps below.
    await createDocumentWithContent(
      page,
      'Dragon Story',
      'The fearless knight defeated the ancient dragon.'
    );
    await createDocumentWithContent(
      page,
      'Alpha Document',
      'Content of Alpha Document with special keyword zebrafish.'
    );
    await createDocumentWithContent(
      page,
      'Beta Document',
      'Content of Beta Document with special keyword zebrafish.'
    );

    await test.step('finds matching document by keyword', async () => {
      await pressShortcut(page, 'Shift+f');
      await expect(dialog).toBeVisible();

      await input.fill('dragon');

      await expect(results).toBeVisible();
      await expect(results).toContainText('Dragon Story');
    });

    await test.step('arrow keys navigate between matching results', async () => {
      // Switch to a query that matches multiple docs. The scan is debounced
      // and progressive, so wait until scanning completes before exercising
      // the selection model (result DOM may otherwise re-render mid-test).
      await input.fill('zebrafish');
      await expect(page.getByTestId('project-search-progress')).toBeHidden();

      const firstResult = page.getByTestId('project-search-result-0');
      const secondResult = page.getByTestId('project-search-result-1');
      await expect(secondResult).toBeVisible();

      // Keyboard-only: the input is already focused, and moving the mouse
      // would let result mouseenter handlers fight the keyboard selection.
      await expect(firstResult).toHaveClass(/selected/);

      await input.press('ArrowDown');
      await expect(secondResult).toHaveClass(/selected/);

      await input.press('ArrowUp');
      await expect(firstResult).toHaveClass(/selected/);
    });

    await test.step('clicking a result opens the document and closes the dialog', async () => {
      const firstResult = page.getByTestId('project-search-result-0');
      await firstResult.click();
      await expect(dialog).not.toBeVisible();
    });

    await test.step('a tag put on a document finds it, with and without text', async () => {
      await page.getByTestId('element-Dragon Story').click();
      await page.getByTestId('status-bar-tags-button').click();
      await page.getByTestId('tag-chip-input').fill('Winged');
      await page.getByRole('option', { name: 'Winged' }).click();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('tag-chip-input')).toBeHidden();

      await pressShortcut(page, 'Shift+f');
      await page.getByTestId('project-search-filter-toggle').click();
      await page
        .locator('[data-testid^="filter-tag-"]')
        .filter({ hasText: 'Winged' })
        .click();
      await expect(results.getByRole('option')).toHaveCount(1);
      await expect(results).toContainText('Dragon Story');

      await input.fill('knight');
      await expect(results).toContainText('fearless knight');
      await input.fill('zebrafish');
      await expect(page.getByTestId('project-search-empty')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
    });

    await test.step('the filters are still on when search opens again', async () => {
      await pressShortcut(page, 'Shift+f');
      await expect(results.getByRole('option')).toHaveCount(1);
      await expect(results).toContainText('Dragon Story');
      await page.getByTestId('clear-filters').click();
      await expect(results.getByRole('option')).not.toHaveCount(1);
    });

    await test.step('a small window works with a mouse, and Escape leaves only its list of tags', async () => {
      const size = page.viewportSize()!;
      await page.setViewportSize({ width: 390, height: 800 });

      // A mouse has no swipe: the arrows and the wheel move the rows
      const types = page
        .getByTestId('project-search-filters')
        .locator('.filter-section')
        .first();
      const last = types.getByRole('button', { name: 'Timelines' });
      const first = types.getByRole('button', { name: 'Documents' });
      await expect(last).not.toBeInViewport({ ratio: 0.9 });
      await types.getByRole('button', { name: 'Show more filters' }).click();
      await expect(last).toBeInViewport({ ratio: 0.9 });
      await last.hover();
      await page.mouse.wheel(0, -1000);
      await expect(first).toBeInViewport({ ratio: 0.9 });

      await page.getByTestId('find-tags').click();
      await page.getByTestId('filter-picker-input').fill('wing');
      await page
        .locator('[data-testid^="filter-picker-item-"]')
        .filter({ hasText: 'Winged' })
        .click();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('filter-picker')).toBeHidden();
      await expect(page.getByTestId('find-tags')).toBeFocused();
      await expect(results.getByRole('option')).toHaveCount(1);

      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await page.setViewportSize(size);
    });

    await test.step("a tag's count in the settings lists the document", async () => {
      await page.getByTestId('sidebar-settings-button').click();
      await page.getByTestId('nav-tags').click();
      await page
        .locator('[data-testid^="tag-row-"]')
        .filter({ hasText: 'Winged' })
        .getByRole('button', { name: '1 element' })
        .click();
      await expect(results).toContainText('Dragon Story');
    });
  });
});
