/**
 * Custom project home page - Local Mode
 *
 * Builds a home page from blocks and checks what a visitor sees: text, links,
 * a document, an image. Covers the draft surviving a tab switch, reordering,
 * persistence over a reload, and going back to the default page.
 */
import { type Page } from '@playwright/test';

import {
  createProjectWithTwoSteps,
  DEMO_ASSETS,
  storeRealMediaInIndexedDB,
  waitForElementsDocSettled,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

const SLUG = 'home-page';

async function addBlock(page: Page, type: string): Promise<void> {
  await page.getByTestId('home-editor-add').click();
  await page.getByTestId(`home-editor-add-${type}`).click();
  await expect(page.getByTestId(`home-editor-block-${type}`)).toBeVisible();
}

async function pickElement(page: Page, name: string): Promise<void> {
  const dialog = page.getByRole('dialog');
  await dialog
    .getByTestId('element-picker-item')
    .filter({ hasText: name })
    .click();
  await dialog.getByTestId('element-picker-confirm').click();
  await expect(dialog).toBeHidden();
}

test.describe('Custom project home page', () => {
  test('build, preview, save, reload and reset', async ({
    localPage: page,
  }) => {
    await createProjectWithTwoSteps(page, 'Home Page Test', SLUG);
    await page.waitForURL(new RegExp(`testuser/${SLUG}`));
    await expect(page.getByTestId('project-tree')).toBeVisible();
    await storeRealMediaInIndexedDB(
      page,
      `testuser/${SLUG}`,
      'img-home-map',
      DEMO_ASSETS.images.landscapePencil,
      'map.png'
    );
    const home = page.getByTestId('home-tab-content');
    const blocks = home.locator('.home-block');

    await test.step('the default page has details and recent elements', async () => {
      await page.getByTestId('toolbar-home-button').click();
      await expect(page.getByTestId('project-cover-edit')).toBeVisible();
      await expect(page.getByTestId('home-block-recent')).toBeVisible();
    });

    await test.step('add a text, a links, a document and an image block', async () => {
      await page.getByTestId('customize-home-button').click();
      await addBlock(page, 'text');
      await page
        .getByTestId('home-block-markdown')
        .fill('# Start here\n\nRead the **outline** first.');
      await addBlock(page, 'links');
      await page.getByTestId('home-block-add-links').click();
      await pickElement(page, 'README');
      await addBlock(page, 'document');
      await page.getByTestId('home-block-choose').click();
      await pickElement(page, 'README');
      await expect(page.getByTestId('home-block-chosen')).toHaveText('README');
      await addBlock(page, 'image');
      await page.getByTestId('home-block-choose-image').click();
      await page.getByTestId('media-selector-item-img-home-map').click();
      await page.getByTestId('media-selector-confirm').click();
      await page.getByTestId('home-block-alt').fill('Map of the coast');
    });

    await test.step('blocks can be moved and removed', async () => {
      const text = page.getByTestId('home-editor-block-text');
      // Below header, pinned and recent: up twice puts it under the header.
      await text.getByTestId('home-block-up').click();
      await expect(text.getByTestId('home-block-up')).toBeFocused();
      await text.getByTestId('home-block-up').click();
      await page
        .getByTestId('home-editor-block-recent')
        .getByTestId('home-block-remove')
        .click();
    });

    await test.step('the draft survives opening another tab', async () => {
      await page.getByTestId('element-README').click();
      await expect(home).toBeHidden();
      await page.getByTestId('toolbar-home-button').click();
      await expect(page.getByTestId('home-block-markdown')).toHaveValue(
        /outline/
      );
    });

    const expectCustomPage = async (): Promise<void> => {
      await expect(blocks).toHaveCount(5);
      await expect(blocks.nth(1)).toHaveAttribute(
        'data-testid',
        'home-block-text'
      );
      await expect(
        home.getByRole('heading', { name: 'Start here' })
      ).toBeVisible();
      await expect(home.getByTestId('home-link-README')).toBeVisible();
      await expect(home.getByTestId('home-document-text')).not.toBeEmpty();
      await expect(home.getByAltText('Map of the coast')).toBeVisible();
    };

    await test.step('preview, then save', async () => {
      await page.getByTestId('home-editor-preview').click();
      await expectCustomPage();
      await page.getByTestId('home-editor-save').click();
      await expect(page.getByTestId('home-editor')).toBeHidden();
      await expectCustomPage();
    });

    await test.step('the page is still there after a reload', async () => {
      await waitForElementsDocSettled(page, 'testuser', SLUG);
      await page.reload();
      await page.getByTestId('toolbar-home-button').click();
      await expectCustomPage();
    });

    await test.step('a link block opens its element', async () => {
      await home.getByTestId('home-link-README').click();
      await expect(page).toHaveURL(/\/document\//);
      await page.getByTestId('toolbar-home-button').click();
    });

    await test.step('cancel keeps the page, reset brings the default back', async () => {
      await page.getByTestId('customize-home-button').click();
      await page.getByTestId('home-editor-reset').click();
      await page.getByTestId('home-editor-cancel').click();
      await expect(blocks).toHaveCount(5);

      await page.getByTestId('customize-home-button').click();
      await page.getByTestId('home-editor-reset').click();
      await page.getByTestId('home-editor-save').click();
      await expect(blocks).toHaveCount(2);
      await expect(page.getByTestId('home-block-recent')).toBeVisible();
    });
  });
});
