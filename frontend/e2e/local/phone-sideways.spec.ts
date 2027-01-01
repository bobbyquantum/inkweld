/**
 * A Phone Held Sideways - Local Mode
 *
 * Its page is 330 to 370 pixels high, and only 100 to 190 while the keyboard
 * of an Android phone is open. The menu used to have no room left for the
 * chapters there, and the bars around a text none for the text.
 *
 * Many phones and small tablets also change between the narrow and the wide
 * layout when they are turned. The open page has to stay the same one then:
 * a new editor has no cursor, no place in the text and nothing to undo.
 */
import { pressShortcut } from '../common';
import { DEMO_ASSETS, getDemoAssetPath } from '../common/test-helpers';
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

  test('a chapter goes on in the same place when the phone is turned', async ({
    localPageWithProject: page,
  }) => {
    await page.setViewportSize({ width: 412, height: 915 });
    await page.goto('/testuser/test-project');
    await page.locator('mat-toolbar.mobile-toolbar button').first().click();
    await page.getByTestId('element-README').click();
    await page
      .locator('.ProseMirror')
      .fill(
        Array.from(
          { length: 60 },
          (_, i) => `Paragraph ${i + 1}: the ferry left at two in the morning.`
        ).join('\n')
      );
    const paragraph = page.locator('.ProseMirror p', {
      hasText: 'Paragraph 30:',
    });
    await paragraph.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' It rained.');

    // The page above the text goes, and the text stays where it is
    const top = page.locator('.ProseMirror p', { hasText: 'Paragraph 25:' });
    await expect(top).toBeInViewport();
    await page.setViewportSize({ width: 915, height: 412 });
    await expect(page.getByTestId('sidebar-exit-button')).toBeInViewport();
    await expect(top).toBeInViewport();
    await page.keyboard.type(' Nobody spoke.');
    await expect(paragraph).toContainText('It rained. Nobody spoke.');
    await expect(paragraph).toBeInViewport();

    await page.setViewportSize({ width: 412, height: 915 });
    await expect(page.getByTestId('sidebar-exit-button')).toBeHidden();
    await expect(paragraph).toBeInViewport();
    await page.getByTestId('toolbar-undo').click();
    await expect(page.locator('.ProseMirror')).not.toContainText(
      'Nobody spoke.'
    );
  });

  test('what is entered while the phone is turned gets into the text', async ({
    localPageWithProject: page,
  }) => {
    const upright = { width: 412, height: 780 };
    const sideways = { width: 915, height: 356 };
    await page.setViewportSize(upright);
    await page.goto('/testuser/test-project');
    await page.locator('mat-toolbar.mobile-toolbar button').first().click();
    await page.getByTestId('element-README').click();
    const text = page.locator('.ProseMirror');
    await text.fill('Notes\nThe ferry\nThe harbour\nThe island');
    const line = (name: string) => text.locator('p', { hasText: name });

    await test.step('a comment', async () => {
      await line('ferry').click({ clickCount: 3 });
      await pressShortcut(page, 'Alt+m');
      await page.getByTestId('comment-text-input').fill('Which one?');
      await page.setViewportSize(sideways);
      await expect(page.getByTestId('sidebar-exit-button')).toBeInViewport();
      await page.getByTestId('submit-comment-btn').click();
      await expect(text.locator('.comment-highlight')).toHaveText('The ferry');
    });

    await test.step('a link', async () => {
      await line('harbour').click({ clickCount: 3 });
      await pressShortcut(page, 'k');
      await page.getByTestId('link-url-input').fill('https://example.org/');
      await page.setViewportSize(upright);
      await expect(page.getByTestId('sidebar-exit-button')).toBeHidden();
      await page.getByTestId('link-confirm-button').click();
      await expect(text.locator('a')).toHaveText('The harbour');
    });

    await test.step('a picture', async () => {
      await line('island').click();
      await page.getByTestId('toolbar-overflow-btn').click();
      await page.getByTestId('overflow-image').click();
      await page
        .getByTestId('insert-image-file-input')
        .setInputFiles(getDemoAssetPath(DEMO_ASSETS.covers.demo1));
      await expect(page.getByTestId('insert-image-apply')).toBeEnabled();
      await page.setViewportSize(sideways);
      await expect(page.getByTestId('sidebar-exit-button')).toBeInViewport();
      await page.getByTestId('insert-image-apply').click();
      await expect(text.locator('img[data-media-id]')).toBeVisible();
    });
  });
});
