/**
 * Editor appearance and zen mode's writing aids — Local Mode
 *
 * The writing settings in Settings → Appearance (font, size, column width)
 * style the document editor through CSS custom properties, and survive a
 * reload. Zen mode's status line switches focus mode and typewriter scrolling
 * on the zen editor, and fades while the user types.
 */
import { type Locator, type Page } from '@playwright/test';

import { openProjectFromGrid } from '../common/test-helpers';
import { expect, openUserSettings, test } from './fixtures';

/** Open the project and create a document; returns its editable element. */
async function createDocument(page: Page, name: string): Promise<Locator> {
  await openProjectFromGrid(page);
  await expect(page.getByTestId('project-tree')).toBeVisible();

  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-item').click();
  const nameInput = page.getByTestId('element-name-input');
  await nameInput.waitFor({ state: 'visible' });
  await nameInput.fill(name);
  await page.getByTestId('create-element-button').click();

  const editor = page.getByTestId('document-editor').locator('.ProseMirror');
  await expect(editor).toBeVisible();
  return editor;
}

test.describe('Editor appearance', () => {
  test('applies the writing settings to the editor and keeps them', async ({
    localPageWithProject: page,
  }) => {
    await test.step('choose a font, size and column width in settings', async () => {
      await openUserSettings(page);
      await page.getByTestId('settings-appearance-tab').click();

      await page.getByTestId('editor-font-select').click();
      await page.getByTestId('editor-font-typewriter').click();

      const sizeSlider = page.getByTestId('editor-font-size-slider');
      await sizeSlider.focus();
      for (let i = 0; i < 4; i++) {
        await sizeSlider.press('ArrowRight');
      }
      await expect(page.getByTestId('editor-font-size-value')).toContainText(
        '20'
      );

      await page.getByTestId('editor-column-width-narrow').click();

      const preview = page.getByTestId('editor-appearance-preview');
      await expect(preview).toHaveCSS('--editor-font-size', '20px');
      await expect(preview).toHaveCSS('--editor-column-width', '60ch');

      await page.getByTestId('settings-close-button').click();
      await expect(preview).toBeHidden();
    });

    const editor = await createDocument(page, 'Appearance Doc');

    await test.step('the editor uses them', async () => {
      await expect(editor).toHaveCSS('font-size', '20px');
      await expect(editor).toHaveCSS('font-family', /Courier Prime/);
    });

    await test.step('they survive a reload', async () => {
      await page.reload();
      const reloaded = page
        .getByTestId('document-editor')
        .locator('.ProseMirror');
      await expect(reloaded).toBeVisible();
      await expect(reloaded).toHaveCSS('font-size', '20px');
    });

    await test.step('reset puts the defaults back', async () => {
      await page.goto('/');
      await openUserSettings(page);
      await page.getByTestId('settings-appearance-tab').click();
      await page.getByTestId('editor-appearance-reset').click();
      await expect(page.getByTestId('editor-appearance-preview')).toHaveCSS(
        '--editor-font-size',
        '16px'
      );
      await expect(page.getByTestId('editor-appearance-reset')).toBeDisabled();
    });
  });
});

test.describe('Zen mode writing aids', () => {
  test('focus mode and typewriter scrolling from the zen status line', async ({
    localPageWithProject: page,
  }) => {
    const editor = await createDocument(page, 'Zen Doc');
    await editor.click();
    await page.keyboard.type('First paragraph.');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Second paragraph.');

    await page.getByTestId('toolbar-zen-mode').click();
    const overlay = page.getByTestId('zen-status-overlay');
    await expect(overlay).toBeVisible();
    await expect(page.getByTestId('zen-word-count')).toContainText('4');

    const zenEditor = page.locator('.zen-mode-overlay .ProseMirror');
    await expect(zenEditor).toBeVisible();

    await test.step('focus mode dims all but the caret block', async () => {
      const focusToggle = page.getByTestId('zen-focus-toggle');
      await focusToggle.click();
      await expect(focusToggle).toHaveAttribute('aria-pressed', 'true');
      await expect(zenEditor).toHaveClass(/writing-focus-mode/);

      await zenEditor.locator('p').first().click();
      const active = zenEditor.locator('.writing-focus-active');
      await expect(active).toHaveCount(1);
      await expect(active).toHaveText('First paragraph.');
    });

    await test.step('typewriter scrolling switches on', async () => {
      const typewriterToggle = page.getByTestId('zen-typewriter-toggle');
      await typewriterToggle.click();
      await expect(typewriterToggle).toHaveAttribute('aria-pressed', 'true');
      await expect(zenEditor).toHaveClass(/writing-typewriter-mode/);
    });

    await test.step('the status line fades while typing and returns on mouse movement', async () => {
      await zenEditor.locator('p').last().click();
      await page.keyboard.type(' More');
      await expect(overlay).toHaveClass(/zen-status-overlay--faded/);
      await expect(page.getByTestId('zen-session-words')).toContainText('+1');

      await page.mouse.move(10, 10);
      await page.mouse.move(40, 40);
      await expect(overlay).not.toHaveClass(/zen-status-overlay--faded/);
    });

    await test.step('leaving zen mode keeps the main editor undimmed', async () => {
      await page.getByTestId('zen-mode-close').click();
      await expect(overlay).toBeHidden();
      await expect(editor).not.toHaveClass(/writing-focus-mode/);
      await expect(editor).toContainText('Second paragraph. More');
    });
  });
});
