/**
 * Outdated Window Tests - Local Mode
 *
 * All windows of a browser share its document databases. Once a build with a
 * newer sync protocol has started in one of them, windows on this build must
 * stop, or they delete what they don't know from the chapters they open. The
 * newer build is played by a page that raises the marker, as it would.
 */
import { type Page } from '@playwright/test';

import {
  createProjectWithTwoSteps,
  documentDbName,
  waitForIndexedDBPersisted,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

const MARKER = 'inkweld-newest-sync-protocol';

/** Another window of the same browser in which a newer build starts. */
async function startNewerBuild(page: Page): Promise<Page> {
  const other = await page.context().newPage();
  await other.goto('/manifest.webmanifest');
  await other.evaluate(key => localStorage.setItem(key, '99'), MARKER);
  return other;
}

test.describe('Outdated window', () => {
  test('stops a window that is open and keeps what was typed', async ({
    localPage: page,
  }) => {
    await createProjectWithTwoSteps(page, 'Open Book', 'open-book');
    await page.getByTestId('element-README').click();
    const editor = page.locator('.ProseMirror');
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('Typed just before the update.');

    await startNewerBuild(page);

    await expect(page.getByTestId('outdated-window')).toBeVisible();
    await expect(page.getByTestId('outdated-window-help')).toHaveCount(0);
    // The app behind the notice is gone, not only covered.
    await expect(editor).toHaveCount(0);
    await expect(page.locator('router-outlet')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('outdated-window')).toBeVisible();

    await waitForIndexedDBPersisted(
      page,
      await documentDbName(page, 'testuser:open-book:readme-novel'),
      ['Typed just before the update.']
    );

    // The stored updates also hold deleted text, so look at the chapter too.
    await page.getByTestId('outdated-window-reload').click();
    const help = page.getByTestId('outdated-window-help');
    await help.locator('summary').click();
    await page.getByTestId('outdated-window-use-older').click();
    await expect(editor).toContainText('Typed just before the update.');
  });

  test('gives a way on after the app was put back to an older version', async ({
    localPage: page,
  }) => {
    await expect(page.getByTestId('create-new-project-button')).toBeVisible();
    const other = await startNewerBuild(page);
    await other.close();

    await page.getByTestId('outdated-window-reload').click();
    const help = page.getByTestId('outdated-window-help');
    await expect(help).toBeVisible();
    await expect(page.locator('router-outlet')).toHaveCount(0);

    await help.locator('summary').click();
    await page.getByTestId('outdated-window-use-older').click();
    await expect(page.getByTestId('create-new-project-button')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('create-new-project-button')).toBeVisible();
    await expect(page.getByTestId('outdated-window')).toHaveCount(0);
  });
});
