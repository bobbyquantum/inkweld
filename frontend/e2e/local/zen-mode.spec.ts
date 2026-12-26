/**
 * Zen mode — Local Mode
 *
 * Zen mode opens a second editor on the chapter, over the one in the tab.
 * What the app has only once belongs to the editor in front: the cursor, the
 * keyboard shortcuts, the @ list and the find bar.
 *
 * One test, so the project and its documents are only created once.
 */
import { type Page } from '@playwright/test';

import { openProjectFromGrid, pressShortcut } from '../common/test-helpers';
import { expect, test } from './fixtures';

/** Create a document in the open project and write its paragraphs. */
async function createDocument(
  page: Page,
  name: string,
  ...paragraphs: string[]
): Promise<void> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-item').click();
  await page.getByTestId('element-name-input').fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(page.getByRole('tab', { name })).toBeVisible();

  const editor = page.getByTestId('document-editor').locator('.ProseMirror');
  await expect(editor).toHaveText('');
  await editor.click();
  for (const [index, paragraph] of paragraphs.entries()) {
    if (index > 0) await page.keyboard.press('Enter');
    await page.keyboard.type(paragraph);
  }
  await expect(editor.locator('p')).toHaveText(paragraphs);
}

test.describe('Zen mode', () => {
  test('goes on where the writer was, with all the editor can do', async ({
    localPageWithProject: page,
  }) => {
    const tab = page.locator('.main-container .ProseMirror');
    const zen = page.locator('.zen-mode-overlay .ProseMirror');
    const openZenMode = async () => {
      await page.getByTestId('toolbar-zen-mode').click();
      await expect(zen).toBeFocused();
    };
    const closeZenMode = async () => {
      await page.getByTestId('zen-mode-close').click();
      await expect(zen).toBeHidden();
    };

    await openProjectFromGrid(page);
    await createDocument(page, 'Boris', 'Boris is a sailor.');
    await createDocument(
      page,
      'Ferry',
      'The night ferry left.',
      'Nobody saw it.'
    );

    await test.step('the cursor goes along, and comes back', async () => {
      await tab.locator('p').first().click();
      await page.keyboard.press('End');
      await openZenMode();
      await page.keyboard.type(' Quietly.');
      await expect(zen.locator('p').first()).toHaveText(
        'The night ferry left. Quietly.'
      );

      await closeZenMode();
      await expect(tab).toBeFocused();
      await page.keyboard.type(' Late.');
      await expect(tab.locator('p').first()).toHaveText(
        'The night ferry left. Quietly. Late.'
      );
    });

    await test.step('a shortcut opens one window', async () => {
      await openZenMode();
      await pressShortcut(page, 'k');
      await expect(page.getByTestId('link-url-input').first()).toBeVisible();
      await page.getByTestId('link-cancel-button').last().click();
      await expect(page.getByTestId('link-url-input')).toHaveCount(0);
    });

    const line = zen.locator('p').last();

    await test.step('a mention goes into the text', async () => {
      await line.click();
      await page.keyboard.press('End');
      await page.keyboard.type(' Only @Bor');
      await expect(page.getByTestId('element-ref-popup')).toHaveCount(1);
      await page.getByTestId('element-ref-result-item').first().press('Enter');
      await expect(line.getByTestId('element-ref')).toHaveText(/Boris/);
    });

    await test.step('after the @ list was closed, the text goes on', async () => {
      await page.keyboard.type(' at @');
      await expect(page.getByTestId('element-ref-popup')).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('element-ref-popup')).toHaveCount(0);
      await page.keyboard.type('sea');
      await expect(line).toHaveText(/at @sea$/);
    });

    await test.step('the search is on top, and searches this text', async () => {
      await pressShortcut(page, 'f');
      await expect(page.getByTestId('find-bar')).toHaveCount(1);
      await page.getByTestId('find-input').fill('nobody');
      await expect(page.getByTestId('find-match-counter')).toContainText(
        '1 of 1'
      );
      await expect(zen.locator('.find-match')).toHaveText('Nobody');
      await page.keyboard.press('Escape');
    });

    await test.step('another chapter opens in it', async () => {
      await pressShortcut(page, 'p');
      await page.getByTestId('quick-open-search').fill('Boris');
      await page.keyboard.press('Enter');
      await expect(zen).toHaveText('Boris is a sailor.');
      await zen.click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type(' He sings.');
      await closeZenMode();
      await expect(tab).toHaveText('Boris is a sailor. He sings.');
    });

    await test.step('the search works in the tab again', async () => {
      await tab.click();
      await pressShortcut(page, 'f');
      await page.getByTestId('find-input').fill('sings');
      await expect(tab.locator('.find-match')).toHaveText('sings');
    });
  });
});
