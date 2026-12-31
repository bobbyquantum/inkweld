/**
 * Undo and Redo — Local Mode
 *
 * A chapter can be open in several editors at once: in its tab, in zen mode
 * over that, and in another window. What is written in one of them reaches the
 * others as a whole new text. Undo still takes back what was done last, and
 * only what was done in this window.
 */
import { type Locator, type Page } from '@playwright/test';

import { openProjectFromGrid, pressShortcut } from '../common/test-helpers';
import { expect, test } from './fixtures';

/** The editor in the tab, which zen mode covers. */
const tabOf = (page: Page) => page.locator('.main-container .ProseMirror');

/** Opens a new chapter in its tab. */
async function createChapter(page: Page, name: string): Promise<Locator> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-item').click();
  await page.getByTestId('element-name-input').fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(page.getByRole('tab', { name })).toBeVisible();
  await expect(tabOf(page)).toHaveText('');
  return tabOf(page);
}

/** Writes at the end of the text, in one go. */
async function writeAtEnd(text: Locator, words: string): Promise<void> {
  const { keyboard } = text.page();
  await text.click();
  await keyboard.press('Control+End');
  await keyboard.insertText(words);
  await expect(text).toContainText(words);
}

/** Which of the two buttons of the toolbar are greyed out. */
async function expectGreyed(
  page: Page,
  { undo, redo }: { undo: boolean; redo: boolean }
): Promise<void> {
  const buttons = { undo, redo };
  for (const [name, isGreyed] of Object.entries(buttons)) {
    await expect(page.getByTestId(`toolbar-${name}`)).toHaveAttribute(
      'aria-disabled',
      String(isGreyed)
    );
  }
}

test.describe('Undo and Redo', () => {
  test('go through what was written in the tab and in zen mode', async ({
    localPageWithProject: page,
  }) => {
    await openProjectFromGrid(page);
    const tab = await createChapter(page, 'Ferry');
    const zen = page.locator('.zen-mode-overlay .ProseMirror');
    const openZenMode = async () => {
      await page.getByTestId('toolbar-zen-mode').click();
      await expect(zen).toBeFocused();
    };
    const closeZenMode = async () => {
      await page.getByTestId('zen-mode-close').click();
      await expect(zen).toBeHidden();
    };

    await test.step('there is nothing to take back in a new chapter', async () => {
      await expectGreyed(page, { undo: true, redo: true });
    });

    await test.step('zen mode takes back what was written in the tab', async () => {
      await writeAtEnd(tab, 'The ferry left.');
      await expectGreyed(page, { undo: false, redo: true });
      await openZenMode();
      await pressShortcut(page, 'z');
      await expect(zen).toHaveText('');
      await pressShortcut(page, 'Shift+Z');
      await expect(zen).toHaveText('The ferry left.');
    });

    await test.step('the tab takes back what was written in zen mode', async () => {
      await writeAtEnd(zen, ' Nobody saw it.');
      await closeZenMode();
      await expect(tab).toHaveText('The ferry left. Nobody saw it.');

      await page.getByTestId('toolbar-undo').click();
      await expect(tab).toHaveText('The ferry left.');
      await expectGreyed(page, { undo: false, redo: false });

      await page.getByTestId('toolbar-undo').click();
      await expect(tab).toHaveText('');
      await expectGreyed(page, { undo: true, redo: false });

      await page.getByTestId('toolbar-redo').click();
      await page.getByTestId('toolbar-redo').click();
      await expect(tab).toHaveText('The ferry left. Nobody saw it.');
      await expectGreyed(page, { undo: false, redo: true });
    });
  });

  test('leave alone what was written in another window', async ({
    localPageWithProject: page,
  }) => {
    await openProjectFromGrid(page);
    const first = await createChapter(page, 'Ferry');
    await writeAtEnd(first, 'The ferry left.');

    const other = await page.context().newPage();
    await other.goto(page.url());
    const second = tabOf(other);
    await expect(second).toHaveText('The ferry left.');
    await writeAtEnd(second, ' Nobody saw it.');
    await expect(first).toHaveText('The ferry left. Nobody saw it.');

    await page.bringToFront();
    await first.click();
    await pressShortcut(page, 'z');
    for (const text of [first, second]) {
      await expect(text).toHaveText('Nobody saw it.');
    }
    await pressShortcut(page, 'y');
    for (const text of [first, second]) {
      await expect(text).toHaveText('The ferry left. Nobody saw it.');
    }

    await other.bringToFront();
    await second.click();
    await pressShortcut(other, 'z');
    for (const text of [first, second]) {
      await expect(text).toHaveText('The ferry left.');
    }
    await expectGreyed(other, { undo: true, redo: false });
  });
});
