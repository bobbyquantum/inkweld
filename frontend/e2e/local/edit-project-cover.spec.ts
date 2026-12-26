/**
 * Edit Project Dialog — Cover Image Tests (Local Mode)
 *
 * Regression coverage for "Select from Library" in the edit project dialog,
 * which silently failed for two compounding reasons:
 *
 * 1. The cover buttons inside the dialog's <form> had no `type` attribute,
 *    so they defaulted to type="submit" — clicking one submitted the form,
 *    onSave() closed the dialog ("Project updated successfully") before the
 *    crop flow could even start.
 * 2. The app runs zoneless change detection, and the library-select flow
 *    assigned cropper state (plain properties) from an async continuation,
 *    which never scheduled change detection — the crop view never rendered.
 *
 * This test drives the real UI end-to-end: pick an image from the media
 * library and the crop view MUST render while the dialog stays open.
 */
import { type Page } from '@playwright/test';

import {
  DEMO_ASSETS,
  openProjectFromGrid,
  storeRealMediaInIndexedDB,
  waitForElementsDocSettled,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

test.describe('Edit Project Dialog - select cover from library', () => {
  test('selecting a library image opens the crop view and applies the cover', async ({
    localPageWithProject: page,
  }) => {
    // The media selector dialog always checks the server for extra items,
    // even in local mode (MediaSyncService.checkSyncStatus). Fulfill that one
    // endpoint with an empty list so the fixture's "no API calls in local
    // mode" guard is not tripped. Routes registered here take precedence over
    // the fixture's catch-all abort route.
    await page.route('**/api/v1/media/**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0 }),
      });
    });

    await test.step('seed a real image into the project media library', async () => {
      await storeRealMediaInIndexedDB(
        page,
        'testuser/test-project',
        'library-cover',
        DEMO_ASSETS.covers.demo1,
        'library-cover.png'
      );
    });

    await test.step('open the edit project dialog from the project home tab', async () => {
      await openProjectFromGrid(page);
      await page.waitForURL(/\/.+\/.+/);
      await page.waitForLoadState('domcontentloaded');

      await page.getByTestId('project-cover-edit').click();
      await expect(page.getByTestId('edit-project-dialog')).toBeVisible();
    });

    const editDialog = page.getByTestId('edit-project-dialog');

    await test.step('choose the image via Select from Library', async () => {
      await editDialog
        .getByRole('button', { name: 'Select from Library' })
        .click();

      const mediaDialog = page.getByTestId('media-selector-dialog');
      await expect(mediaDialog).toBeVisible();

      await mediaDialog
        .getByRole('button', { name: /library-cover\.png/ })
        .click();
      await mediaDialog
        .getByRole('button', { name: 'Select', exact: true })
        .click();

      await expect(mediaDialog).not.toBeVisible();

      // The edit dialog must still be open — a form submit here used to
      // close it ("Project updated successfully" snackbar) before the crop
      // view could ever appear.
      await expect(editDialog).toBeVisible();
    });

    await test.step('REGRESSION: the crop view renders after library selection', async () => {
      await expect(
        editDialog.getByRole('heading', { name: 'Crop Cover Image' })
      ).toBeVisible();
      await expect(editDialog.getByTestId('cover-cropper')).toBeVisible();
    });

    await test.step('apply the crop and see the cover preview', async () => {
      const applyButton = editDialog.getByRole('button', {
        name: 'Apply',
        exact: true,
      });
      // The apply button enables once the cropper emits its first crop event.
      await expect(applyButton).toBeEnabled();
      await applyButton.click();

      await expect(editDialog.getByTestId('cover-preview')).toBeVisible();
      await editDialog.getByTestId('edit-project-save').click();
      await expect(editDialog).toBeHidden();
    });

    await test.step('put it on the title page of a PDF', async () => {
      await page.goto('/testuser/test-project/publish-plans');
      await page.getByTestId('create-publish-plan-button').click();
      await page.getByTestId('format-select').click();
      await page.getByTestId('format-option-PDF_SIMPLE').click();
      await page.getByTestId('nav-contents').click();
      await page.getByTestId('add-items-button').click();
      await page.getByRole('menuitem', { name: 'Frontmatter' }).click();
      await page.getByTestId('menu-add-frontmatter-title-page').click();
      await page.getByTestId('nav-publish').click();
      await page.getByTestId('generate-button').click();

      await expect(
        page.getByTestId('publish-complete-dialog-title')
      ).toBeVisible({ timeout: 60_000 });
    });
  });
});

test.describe('Live cover', () => {
  /** How many pixels are drawn on the cover that the project's page shows. */
  async function drawnOnCover(page: Page): Promise<number> {
    const image = page.getByTestId('project-cover-edit').locator('img');
    return image.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(img, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      return data.filter((value, i) => i % 4 === 0 && value < 128).length;
    });
  }

  async function drawRectangle(page: Page, top: number): Promise<void> {
    const stage = (await page.getByTestId('canvas-stage').boundingBox())!;
    const middle = stage.x + stage.width / 2;
    await page.getByTestId('shape-tool').click();
    await page.getByTestId('shape-rect').click();
    await expect(page.locator('.cdk-overlay-backdrop')).toHaveCount(0);
    await page.mouse.move(middle - 50, stage.y + top);
    await page.mouse.down();
    await page.mouse.move(middle + 50, stage.y + top + 60, { steps: 5 });
    await page.mouse.up();
  }

  test('catches up with its canvas when the project is opened', async ({
    localPageWithProject: page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    const objects = page.getByTestId('object-item');
    let before = 0;

    await test.step('design a cover, which is drawn when the canvas closes', async () => {
      await openProjectFromGrid(page);
      await page.getByTestId('project-cover-edit').click();
      await page.getByTestId('design-cover-on-canvas').click();
      await drawRectangle(page, 200);
      await expect(objects).toHaveCount(1);
      await page.getByRole('button', { name: 'Close Cover' }).click();
      await page.getByTestId('toolbar-home-button').click();
      before = await drawnOnCover(page);
      expect(before).toBeGreaterThan(0);
    });

    await test.step('draw more, and leave before the cover is drawn', async () => {
      await page.getByTestId('element-Cover').click();
      await drawRectangle(page, 400);
      await expect(objects).toHaveCount(2);
      await waitForElementsDocSettled(page, 'testuser', 'test-project');
      await page.goto('/testuser/test-project/trash');
    });

    await test.step('see it on the Home tab without opening the canvas again', async () => {
      await page.getByTestId('toolbar-home-button').click();
      await expect.poll(() => drawnOnCover(page)).toBeGreaterThan(before);
    });
  });
});
