/**
 * Quick Open Feature Tests - Local Mode
 *
 * Tests that verify the quick file open functionality (Cmd/Ctrl + P)
 * works correctly for fast navigation within projects.
 *
 * One test, so the project and its documents are only created once.
 */
import { type Page } from '@playwright/test';

import { pressShortcut } from '../common';
import { openProjectFromGrid } from '../common/test-helpers';
import { expect, test } from './fixtures';
/**
 * Open the project (idempotent — checks if we're already inside a project).
 */
async function openProject(page: Page): Promise<void> {
  if (await page.getByTestId('project-card').first().isVisible()) {
    await openProjectFromGrid(page);
  }
  await expect(page.getByTestId('project-tree')).toBeVisible();
}

/**
 * Create a document with the given name via the New Element flow.
 */
async function createDocument(page: Page, name: string): Promise<void> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-item').click();

  const dialogInput = page.getByTestId('element-name-input');
  await dialogInput.waitFor({ state: 'visible' });
  await dialogInput.fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(page.getByTestId(`element-${name}`)).toBeVisible();
}

test.describe('Quick Open', () => {
  test('open, clear and close; search, no match; arrow keys, Enter and click', async ({
    localPageWithProject: page,
  }) => {
    await openProject(page);

    const dialog = page.getByTestId('quick-open-dialog');
    const search = page.getByTestId('quick-open-search');

    await test.step('Cmd/Ctrl+P opens dialog with focused search input', async () => {
      await pressShortcut(page, 'p');
      await expect(dialog).toBeVisible();
      await expect(search).toBeFocused();
    });

    await test.step('clear button clears the search input', async () => {
      await search.fill('test query');
      const clearButton = page.getByTestId('quick-open-clear-button');
      await expect(clearButton).toBeVisible();
      await clearButton.click();
      await expect(search).toHaveValue('');
    });

    await test.step('Escape closes the dialog', async () => {
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
    });

    await createDocument(page, 'Alpha Doc');
    await createDocument(page, 'Beta Doc');
    await page.getByTestId('toolbar-home-button').click();
    await expect(page).not.toHaveURL(/\/document\//);

    await test.step('typing filters the results; ArrowDown / ArrowUp move the selection', async () => {
      await pressShortcut(page, 'p');
      await expect(dialog).toBeVisible();

      await search.fill('xyznonexistent123');
      const results = page.getByTestId('quick-open-results');
      await expect(results).toContainText('No files match');

      await search.fill('Alph');
      await expect(results).toContainText('Alpha Doc');
      await expect(results).not.toContainText('Beta Doc');

      await search.fill('Doc');
      const firstResult = page.getByTestId('quick-open-result-0');
      const secondResult = page.getByTestId('quick-open-result-1');
      await expect(firstResult).toHaveClass(/selected/);

      await page.keyboard.press('ArrowDown');
      await expect(secondResult).toHaveClass(/selected/);

      await page.keyboard.press('ArrowUp');
      await expect(firstResult).toHaveClass(/selected/);
    });

    await test.step('Enter opens the currently selected result', async () => {
      // Currently positioned on result-0 ("Alpha Doc" or "Beta Doc" depending
      // on sort). Pressing Enter should close the dialog and navigate.
      await page.keyboard.press('Enter');
      await expect(dialog).not.toBeVisible();
      await expect(page).toHaveURL(/\/document\//);
    });

    await test.step('clicking a result opens it and closes the dialog', async () => {
      // Go back to home, then reopen quick-open and click a result.
      await page.getByTestId('toolbar-home-button').click();
      await expect(page.getByTestId('home-tab-content')).toBeVisible();

      await pressShortcut(page, 'p');
      await expect(dialog).toBeVisible();
      await search.fill('Doc');

      await page.getByTestId('quick-open-result-0').click();
      await expect(dialog).not.toBeVisible();
      await expect(page).toHaveURL(/\/document\//);
    });
  });
});
