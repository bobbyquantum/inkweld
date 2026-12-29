/**
 * Worldbuilding Template Tests - Local Mode
 *
 * These tests verify worldbuilding functionality in pure local mode.
 * Any API requests will cause the test to fail, ensuring the feature
 * works correctly without a server connection.
 *
 * Consolidated from 7 individual tests into 2 grouped tests using
 * `test.step()`. Test B reuses a single Settings → Templates tab visit
 * to exercise create/clone/edit/delete operations.
 */
import { type Page } from '@playwright/test';

import { openProjectFromGrid } from '../common/test-helpers';
import { expect, test } from './fixtures';

/**
 * Open the project, then create one Character element so that the
 * worldbuilding template library is initialized for the project.
 */
async function openProjectAndInitTemplates(
  page: Page,
  characterName = 'Init Character'
): Promise<void> {
  await openProjectFromGrid(page);
  await expect(page).toHaveURL(/\/.+\/.+/);

  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-character-v1').click();
  await page.getByTestId('element-name-input').fill(characterName);
  await page.getByTestId('create-element-button').click();
  await expect(page.getByTestId(`element-${characterName}`)).toBeVisible();
}

/**
 * Navigate from anywhere in the project shell to Settings → Element Templates.
 */
async function gotoTemplatesTab(page: Page): Promise<void> {
  const settingsButton = page.getByTestId('sidebar-settings-button');
  await expect(settingsButton).toBeVisible();
  await settingsButton.click();
  await page.waitForURL(/\/settings$/);
  await expect(page.getByTestId('settings-tab-content')).toBeVisible();
  await page.getByTestId('nav-templates').click();
  await expect(page.getByTestId('template-card').first()).toBeVisible();
}

test.describe('Worldbuilding Templates', () => {
  test('worldbuilding elements initialize with their expected schemas', async ({
    localPageWithProject: page,
  }) => {
    await openProjectFromGrid(page);
    await page.waitForLoadState('domcontentloaded');

    const elementTypes = [
      { type: 'character-v1', name: 'Test Character', expectedTabKey: 'basic' },
      { type: 'location-v1', name: 'Test Location', expectedTabKey: 'basic' },
      { type: 'wb-item-v1', name: 'Test Item', expectedTabKey: 'basic' },
    ];

    for (const element of elementTypes) {
      await test.step(`creates ${element.type} and shows ${element.expectedTabKey} schema tab`, async () => {
        // If a previous step left a dialog open, close it first.
        const existingDialogs = await page
          .locator('mat-dialog-container')
          .count();
        if (existingDialogs > 0) {
          await page.keyboard.press('Escape');
          await expect(page.locator('mat-dialog-container')).not.toBeVisible();
        }

        const addButton = page.getByTestId('create-new-element');
        await expect(addButton).toBeVisible();
        await addButton.click();

        // Wait for dialog to mount (search field is the first stable signal).
        await expect(
          page.locator('#new-element-type-search-input')
        ).toBeVisible();

        // Element type cards are loaded asynchronously from the schema library.
        try {
          await page.waitForSelector(
            `[data-testid="element-type-${element.type}"]`
          );
        } catch {
          const dialogContent = await page
            .locator('mat-dialog-content')
            .textContent();
          throw new Error(
            `Timeout waiting for element-type-${element.type}. Dialog content: ${dialogContent}`
          );
        }

        await page.getByTestId(`element-type-${element.type}`).click();
        await page.getByTestId('element-name-input').fill(element.name);
        await page.getByTestId('create-element-button').click();

        await expect(page.locator('mat-dialog-container')).toBeHidden();

        await page.getByTestId(`element-${element.name}`).click();
        await expect(page.getByTestId('worldbuilding-editor')).toBeVisible();

        const sidenavTab = page.getByTestId(`nav-${element.expectedTabKey}`);
        const accordionTab = page.getByTestId(
          `accordion-${element.expectedTabKey}`
        );
        await expect(sidenavTab.or(accordionTab)).toBeVisible();

        await page.getByTestId('toolbar-home-button').click();
        await page.waitForLoadState('domcontentloaded');
      });
    }
  });

  test('an element in two windows keeps what is written in each', async ({
    localPageWithProject: page,
  }) => {
    const notes = (window: Page) =>
      window.getByTestId('field-notes').locator('textarea');
    const openFields = async (window: Page) => {
      await expect(window.getByTestId('worldbuilding-editor')).toBeVisible();
      await window.getByTestId('nav-basic').click();
      await expect(notes(window)).toBeVisible();
    };
    await openProjectAndInitTemplates(page, 'Mira');
    await page.getByTestId('element-Mira').click();
    await openFields(page);
    const other = await page.context().newPage();
    await other.goto(page.url());
    await openFields(other);

    await notes(page).fill('Born in teh harbour.');
    await expect(notes(other)).toHaveValue('Born in teh harbour.');
    await notes(other).fill('Born in the harbour.');
    await expect(notes(page)).toHaveValue('Born in the harbour.');
    await notes(page).fill('Born in the harbour. Hates the sea.');
    await expect(notes(other)).toHaveValue(
      'Born in the harbour. Hates the sea.'
    );

    for (const window of [page, other]) {
      await window.reload();
      await openFields(window);
      await expect(notes(window)).toHaveValue(
        'Born in the harbour. Hates the sea.'
      );
    }
  });

  test('custom templates: create, clone, edit fields, use, delete', async ({
    localPageWithProject: page,
  }) => {
    await openProjectAndInitTemplates(page, 'Init Character');
    await gotoTemplatesTab(page);

    await test.step('Create Template button creates a brand-new template', async () => {
      await page.getByTestId('create-template-button').click();
      await expect(page.getByTestId('template-editor-page')).toBeVisible();

      // Schema details (name/icon/description) live in the editor's left nav.
      await page.getByTestId('nav-schema-details').click();

      const nameInput = page.getByTestId('schema-name-input');
      await nameInput.click();
      await nameInput.fill('Custom Event');

      // Icon is a button that opens the picker dialog; pick 'event'.
      await page.getByTestId('schema-icon-button').click();
      await page.getByTestId('icon-picker-option-event').click();
      await page.getByTestId('icon-picker-confirm').click();

      await page
        .getByTestId('schema-description-input')
        .fill('Template for story events');

      // Changes autosave as you type, and the tab takes the template's new name;
      // close it to return to the templates section.
      await page
        .locator('[data-testid="tab-Custom Event"] .close-tab-button')
        .click();
      await expect(page.getByTestId('template-editor-page')).not.toBeVisible();
      await gotoTemplatesTab(page);
      await expect(
        page.getByTestId('template-card').filter({ hasText: 'Custom Event' })
      ).toBeVisible();
    });

    await test.step('cloning Character produces a new template card', async () => {
      const characterCards = page
        .getByTestId('template-card')
        .filter({ hasText: 'Character' });
      await characterCards.getByTestId('clone-template-button').first().click();

      await page.getByLabel(/name/i).fill('Hero Template');
      await page.getByRole('button', { name: 'Rename' }).click();

      // Scope to templates-list to avoid colliding with snackbar text.
      await expect(
        page.getByTestId('templates-list').getByText('Hero Template')
      ).toBeVisible();
    });

    await test.step('field config supports options, nested keys, span and required', async () => {
      // Open Hero Template and add a select field with a nested key.
      await page
        .getByTestId('template-card')
        .filter({ hasText: 'Hero Template' })
        .getByTestId('edit-template-button')
        .click();
      await expect(page.getByTestId('template-editor-page')).toBeVisible();
      await page.getByTestId('nav-schema-details').click();
      await expect(page.getByTestId('schema-name-input')).toHaveValue(
        'Hero Template'
      );
      await page.getByTestId('nav-basic').click();
      const fieldEditButtons = page.getByTestId('field-edit');
      await expect(fieldEditButtons.first()).toBeVisible();
      const fieldCount = await fieldEditButtons.count();
      await page.getByTestId('add-field-basic').click();
      // Wait for the new field to render before targeting its edit button.
      await expect(fieldEditButtons).toHaveCount(fieldCount + 1);

      // Open the newly added field's settings dialog.
      await fieldEditButtons.last().click();
      await expect(page.getByTestId('fc-key')).toBeVisible();

      // Give it a nested key and a select type. Replace the auto-generated key
      // deterministically (select-all + type) instead of fill(), which can
      // append to a programmatically-seeded value in zoneless mode.
      const keyInput = page.getByTestId('fc-key');
      await keyInput.click();
      await keyInput.press('ControlOrMeta+a');
      await keyInput.press('Backspace');
      await keyInput.pressSequentially('traits.origin');
      await page.getByTestId('fc-type').click();
      await expect(page.getByTestId('fc-type-option-date')).toBeVisible();
      await page.getByTestId('fc-type-option-select').click();

      // Options editor appears for select; add a couple of options.
      await expect(page.getByTestId('fc-options')).toBeVisible();
      await page.getByTestId('fc-option-add').click();
      await page.getByTestId('fc-option-input-0').fill('Born');
      await page.getByTestId('fc-option-add').click();
      await page.getByTestId('fc-option-input-1').fill('Foundling');

      // Set required and a 6-column span (click the 6th cell), then save.
      await page.getByTestId('fc-required').click();
      await page.getByTestId('fc-span-cell-5').click();
      await expect(page.getByTestId('fc-span-value')).toHaveText(/6/);
      await page.getByTestId('fc-save').click();
      await expect(page.locator('mat-dialog-container')).not.toBeVisible();
      // Wait for the renamed field to appear in the live preview before
      // closing the tab: the dialog's afterClosed → schemaEdit round-trip is
      // async, and closing too early can drop the last edit.
      await expect(page.getByTestId('field-traits.origin')).toBeVisible();

      // Close the editor tab to return to the templates section.
      await page
        .locator('[data-testid="tab-Hero Template"] .close-tab-button')
        .click();
      await expect(page.getByTestId('template-editor-page')).not.toBeVisible();
    });

    await test.step('custom template can be used to create an element with the right icon', async () => {
      // We're on the templates section after closing the editor; go home.
      await page.getByTestId('toolbar-home-button').click();
      await expect(page.getByTestId('create-new-element')).toBeVisible();
      await page.getByTestId('create-new-element').click();

      const customHeroOption = page
        .locator('[data-testid^="element-type-"]')
        .filter({ hasText: 'Hero Template' });
      await expect(customHeroOption).toBeVisible();

      const testId = await customHeroOption.getAttribute('data-testid');
      expect(testId).toMatch(/^element-type-custom-\d+$/);

      await customHeroOption.click();
      await page.getByTestId('element-name-input').fill('My Hero');
      await page.getByTestId('create-element-button').click();

      const heroElement = page.getByTestId('element-My Hero');
      await expect(heroElement).toBeVisible();
      // Cloned from Character, so the icon defaults to 'person'.
      await expect(
        heroElement.locator('mat-icon', { hasText: 'person' })
      ).toBeVisible();

      await heroElement.click();
      const sidenavTab = page.getByTestId('nav-basic');
      const accordionTab = page.getByTestId('accordion-basic');
      const basicTab = sidenavTab.or(accordionTab);
      await expect(basicTab).toBeVisible();
      await basicTab.click();

      // The nested select field added earlier persists and renders at its span.
      const originField = page.getByTestId('field-traits.origin');
      await expect(originField).toBeVisible();
      await expect(originField).toHaveClass(/span-6/);
    });

    await test.step('deleting Hero Template removes it from the list', async () => {
      await gotoTemplatesTab(page);

      const heroCard = page
        .getByTestId('template-card')
        .filter({ hasText: 'Hero Template' });
      await heroCard.getByTestId('delete-template-button').click();
      const confirmDialog = page.getByRole('dialog');
      await confirmDialog.getByRole('button', { name: 'Delete' }).click();
      await expect(confirmDialog).not.toBeVisible();

      await expect(
        page.getByTestId('template-card').filter({ hasText: 'Hero Template' })
      ).not.toBeVisible();
    });
  });
});
