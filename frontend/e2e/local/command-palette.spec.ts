/**
 * Command palette and keyboard shortcut sheet - Local Mode
 *
 * The command palette is the quick open dialog in commands mode: Ctrl+Shift+P
 * (or Ctrl+K outside the editor) opens it, and typing `>` in quick open
 * switches to it. `?` and Ctrl+/ open the keyboard shortcut sheet.
 */
import { type Page } from '@playwright/test';

import { openProjectFromGrid } from '../common/test-helpers';
import { expect, test } from './fixtures';

async function openProject(page: Page): Promise<void> {
  if (await page.getByTestId('project-card').first().isVisible()) {
    await openProjectFromGrid(page);
  }
  await expect(page.getByTestId('project-tree')).toBeVisible();
}

/** Move focus off any text field so bare-key shortcuts such as `?` apply. */
async function blurActiveElement(page: Page): Promise<void> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
}

test.describe('Command palette', () => {
  test('should open with Ctrl+Shift+P and run a command', async ({
    localPageWithProject: page,
  }) => {
    await openProject(page);

    const dialog = page.getByTestId('quick-open-dialog');
    const search = page.getByTestId('quick-open-search');

    await test.step('Ctrl+Shift+P opens the palette in commands mode', async () => {
      await page.keyboard.press('Control+Shift+P');
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute('data-mode', 'commands');
      await expect(search).toBeFocused();
      await expect(search).toHaveValue('>');
    });

    await test.step('typing filters the commands', async () => {
      await search.fill('>project settings');
      await expect(
        page.getByTestId('quick-open-command-project.settings')
      ).toBeVisible();
      await expect(
        page.getByTestId('quick-open-command-view.themeDark')
      ).toBeHidden();
    });

    await test.step('Enter runs the selected command and closes the palette', async () => {
      await page.keyboard.press('Enter');
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId('settings-tab-content')).toBeVisible();
    });
  });

  test('should switch quick open between files and commands with >', async ({
    localPageWithProject: page,
  }) => {
    await openProject(page);

    const dialog = page.getByTestId('quick-open-dialog');
    const search = page.getByTestId('quick-open-search');

    await page.keyboard.press('Control+p');
    await expect(dialog).toHaveAttribute('data-mode', 'files');
    await expect(page.getByTestId('quick-open-commands-hint')).toBeVisible();

    await search.fill('>');
    await expect(dialog).toHaveAttribute('data-mode', 'commands');
    await expect(
      page.getByTestId('quick-open-command-help.shortcuts')
    ).toBeVisible();

    await search.fill('');
    await expect(dialog).toHaveAttribute('data-mode', 'files');

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('should keep Ctrl+K for links in the editor and open the palette elsewhere', async ({
    localPageWithProject: page,
  }) => {
    await openProject(page);

    await page.getByTestId('create-new-element').click();
    await page.getByTestId('element-type-item').click();
    const nameInput = page.getByTestId('element-name-input');
    await nameInput.waitFor({ state: 'visible' });
    await nameInput.fill('Palette Doc');
    await page.getByTestId('create-element-button').click();

    const editor = page.locator('ngx-editor .ProseMirror');
    await expect(editor).toBeVisible();

    await test.step('Ctrl+K in the editor opens the insert link dialog', async () => {
      await editor.click();
      await page.keyboard.press('Control+k');
      await expect(page.getByTestId('link-url-input')).toBeVisible();
      await expect(page.getByTestId('quick-open-dialog')).toBeHidden();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('link-url-input')).toBeHidden();
    });

    await test.step('Ctrl+K outside the editor opens the palette', async () => {
      await blurActiveElement(page);
      await page.keyboard.press('Control+k');
      await expect(page.getByTestId('quick-open-dialog')).toHaveAttribute(
        'data-mode',
        'commands'
      );
    });
  });
});

test.describe('Keyboard shortcut sheet', () => {
  test('should open with ? and list shortcuts from the editor and commands', async ({
    localPageWithProject: page,
  }) => {
    await openProject(page);

    const sheet = page.getByTestId('keyboard-shortcuts-dialog');

    await test.step('? opens the sheet', async () => {
      await blurActiveElement(page);
      await page.keyboard.press('?');
      await expect(sheet).toBeVisible();
      await expect(
        page.getByTestId('keyboard-shortcut-editor.bold')
      ).toBeVisible();
      await expect(
        page.getByTestId('keyboard-shortcut-palette.open')
      ).toBeVisible();
    });

    await test.step('the filter narrows the list', async () => {
      await page.getByTestId('keyboard-shortcuts-filter').fill('bold');
      await expect(
        page.getByTestId('keyboard-shortcut-editor.bold')
      ).toBeVisible();
      await expect(
        page.getByTestId('keyboard-shortcut-palette.open')
      ).toBeHidden();
    });

    await test.step('Escape closes it', async () => {
      await page.keyboard.press('Escape');
      await expect(sheet).toBeHidden();
    });
  });

  test('should not open with ? while typing in a text field', async ({
    localPageWithProject: page,
  }) => {
    await openProject(page);

    await page.keyboard.press('Control+p');
    const search = page.getByTestId('quick-open-search');
    await expect(search).toBeFocused();
    await page.keyboard.press('?');
    await expect(search).toHaveValue('?');
    await expect(page.getByTestId('keyboard-shortcuts-dialog')).toBeHidden();
  });

  test('should open from the account menu', async ({
    localPageWithProject: page,
  }) => {
    await openProject(page);

    await page.getByTestId('user-menu-button').first().click();
    await page.getByTestId('keyboard-shortcuts-menu-item').click();
    await expect(page.getByTestId('keyboard-shortcuts-dialog')).toBeVisible();
  });
});
