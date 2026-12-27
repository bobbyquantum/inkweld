/**
 * A Phone Held Sideways - Local Mode
 *
 * Its page is 330 to 370 pixels high, and only 100 to 190 while the keyboard
 * of an Android phone is open. The menu used to have no room left for the
 * chapters there, and the bars around a text none for the text.
 */
import { pressShortcut } from '../common';
import { expect, test } from './fixtures';

test.describe('A phone held sideways', () => {
  test('its menu shows the chapters above the links', async ({
    localPageWithProject: page,
  }) => {
    await page.setViewportSize({ width: 750, height: 342 });
    await page.goto('/testuser/test-project');
    await page.locator('mat-toolbar.mobile-toolbar button').first().click();

    for (const link of ['media', 'publishing', 'trash', 'settings', 'exit']) {
      await expect(page.getByTestId(`mobile-${link}-button`)).toBeInViewport({
        ratio: 1,
      });
    }
    const chapter = page.getByTestId('element-README');
    await expect(chapter).toBeInViewport({ ratio: 1 });
    await chapter.click();
    await expect(page).toHaveURL(/\/document\/[^/]+$/);
  });

  test('its text stays in sight while the keyboard is open', async ({
    localPageWithProject: page,
  }) => {
    await page.setViewportSize({ width: 780, height: 304 });
    await page.goto('/testuser/test-project');
    await page.getByTestId('element-README').click();
    await page.locator('.ProseMirror p').last().click();

    for (const height of [190, 150, 104]) {
      await page.setViewportSize({ width: 780, height });
      await pressShortcut(page, 'End');
      await page.keyboard.press('Enter');
      await page.keyboard.type(`A page of ${height} pixels.`);
      // The editor scrolls to the cursor, which is lower than its line
      await expect(
        page.locator('.ProseMirror p', { hasText: `A page of ${height}` })
      ).toBeInViewport({ ratio: 0.8 });
    }

    // With the keyboard closed there is room for the bars again
    await page.setViewportSize({ width: 780, height: 304 });
    await expect(page.locator('app-document-breadcrumbs')).toBeInViewport();
    await expect(page.getByTestId('editor-toolbar')).toBeInViewport();
    await expect(page.getByTestId('toolbar-snapshots')).toBeInViewport();
  });
});
