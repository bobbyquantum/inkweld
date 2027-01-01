/**
 * Opening Things without a Tab Bar - Local Mode
 *
 * Selecting a tab changes the page only where there is a tab bar, which goes
 * to the address of the selected tab. A phone, a pop-out window and a desktop
 * with "Use tabs" off have none. There, whatever only selected a tab seemed
 * to do nothing, or left the next words in the chapter that was open before.
 */
import { type Locator, type Page } from '@playwright/test';

import { pressShortcut } from '../common';
import {
  createProjectWithTwoSteps,
  expandTreeFolder,
} from '../common/test-helpers';
import { expect, openUserSettings, test } from './fixtures';

const ACCORD = 'The Moonveil Accord';
const ACCORD_URL = /\/document\/doc-moonveil-accord$/;

const editor = (page: Page): Locator => page.locator('.ProseMirror');

async function createDemoProject(page: Page, slug: string): Promise<void> {
  await page.goto('/');
  await page.getByTestId('empty-state').waitFor();
  await createProjectWithTwoSteps(
    page,
    'No Tab Bar',
    slug,
    undefined,
    'worldbuilding-demo'
  );
  await expect(page.getByTestId('project-tree')).toBeVisible();
}

/** Create a document from the project tree, with some words of its own. */
async function writeNewDocument(page: Page, name: string): Promise<void> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-item').click();
  await page.getByTestId('element-name-input').fill(name);
  await page.getByTestId('create-element-button').click();

  await expect(page).toHaveURL(/\/document\/[^/]+$/);
  await expect(page).not.toHaveURL(ACCORD_URL);
  await expect(editor(page)).not.toContainText('Accord');
  await editor(page).fill(`Words for ${name}.`);
  await expect(editor(page)).toContainText(`Words for ${name}.`);
}

test.describe('Opening things without a tab bar', () => {
  test('on a phone: search, new documents, Undo and templates', async ({
    localPage: page,
  }) => {
    await createDemoProject(page, 'no-tab-bar-phone');
    await page.setViewportSize({ width: 390, height: 844 });
    const openDrawer = () =>
      page.locator('mat-toolbar.mobile-toolbar button').first().click();

    await test.step('a search result opens', async () => {
      await pressShortcut(page, 'Shift+f');
      await page
        .getByTestId('project-search-results')
        .getByRole('option', { name: ACCORD })
        .first()
        .click();

      await expect(page).toHaveURL(ACCORD_URL);
      await expect(editor(page)).toContainText('Accord');
    });

    await test.step('a new document opens, and gets what is typed next', async () => {
      await openDrawer();
      await writeNewDocument(page, 'Second Accord');

      await page.goBack();
      await expect(page).toHaveURL(ACCORD_URL);
      await expect(editor(page)).toContainText('Accord');
      await expect(editor(page)).not.toContainText('Words for');
    });

    await test.step('Undo shows the document again that went to the Trash', async () => {
      await openDrawer();
      await expandTreeFolder(page, 'Chronicles');
      await page.getByTestId(`element-${ACCORD}`).click({ button: 'right' });
      await page.getByTestId('context-menu-move-to-trash').click();
      await expect(page.getByTestId('missing-element')).toBeVisible();

      await page
        .locator('mat-snack-bar-container')
        .getByRole('button', { name: 'Undo' })
        .click();
      await expect(page.getByTestId('missing-element')).toBeHidden();
      await expect(editor(page)).toContainText('Accord');
    });

    await test.step('a template opens its editor', async () => {
      await page.goto('/testuser/no-tab-bar-phone/settings');
      await page.getByRole('button', { name: /Element Templates/ }).click();
      await page.getByTestId('edit-template-button').first().click();

      await expect(page).toHaveURL(/\/schema\/[^/]+$/);
      await expect(page.getByTestId('template-editor-page')).toBeVisible();
    });
  });

  test('on a desktop with "Use tabs" off: Quick Open and new documents', async ({
    localPage: page,
  }) => {
    await createDemoProject(page, 'no-tab-bar-desktop');
    await openUserSettings(page);
    await page.getByRole('tab', { name: 'Project settings' }).click();
    await page.getByRole('switch', { name: 'Use tabs' }).click();
    await page.keyboard.press('Escape');

    await pressShortcut(page, 'p');
    await page.getByTestId('quick-open-search').fill(ACCORD);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(ACCORD_URL);
    await expect(editor(page)).toContainText('Accord');

    await writeNewDocument(page, 'Third Accord');
    await page.goBack();
    await expect(editor(page)).toContainText('Accord');
    await expect(editor(page)).not.toContainText('Words for');
  });
});
