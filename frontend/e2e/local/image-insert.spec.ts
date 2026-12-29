/**
 * Image Insert Feature Tests - Local Mode
 *
 * Tests that verify image insertion functionality works correctly,
 * including the toolbar button, keyboard shortcut, upload, size and crop.
 * (Pasting is not covered: Playwright cannot put an image on the clipboard
 * here.)
 */
import { type Page } from '@playwright/test';

import { pressShortcut } from '../common';
import { openProjectFromGrid } from '../common/test-helpers';
import { expect, test } from './fixtures';
/**
 * Create a deterministic test PNG image entirely in the browser and return
 * its data URL. Used to feed file inputs without shipping fixtures.
 */
async function createTestImageDataUrl(
  page: Page,
  color = 'red',
  width = 200,
  height = 150
): Promise<string> {
  return page.evaluate(
    ({ color, width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, width, height);
      return canvas.toDataURL('image/png');
    },
    { color, width, height }
  );
}

/**
 * Open a project, create a fresh document, and leave the editor focused.
 */
async function createDocumentAndFocus(
  page: Page,
  docName: string
): Promise<void> {
  await openProjectFromGrid(page);
  await expect(page.getByTestId('project-tree')).toBeVisible();

  const newDocButton = page.getByTestId('create-new-element');
  await expect(newDocButton).toBeVisible();
  await newDocButton.click();

  await page.getByTestId('element-type-item').click();

  const dialogInput = page.getByTestId('element-name-input');
  await dialogInput.waitFor({ state: 'visible' });
  await dialogInput.fill(docName);
  await page.getByTestId('create-element-button').click();

  await expect(page.locator('ngx-editor')).toBeVisible();
  await page.locator('ngx-editor .ProseMirror').click();
}

/**
 * Convert a generated data URL into the file payload Playwright's
 * `setInputFiles({ buffer })` expects.
 */
function dataUrlToBuffer(dataUrl: string): Buffer {
  const base64Data = dataUrl.split(',')[1];
  return Buffer.from(base64Data, 'base64');
}

test.describe('Image Insert', () => {
  test('open and cancel the dialog, upload, crop, insert, resize handles, reload', async ({
    localPageWithProject: page,
  }) => {
    await createDocumentAndFocus(page, 'Image Insert Test');

    const imageButton = page.getByTestId('toolbar-image');

    await test.step('clicking the toolbar button opens the Insert Image dialog', async () => {
      await imageButton.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'Insert Image' })
      ).toBeVisible();
      await expect(page.getByTestId('insert-image-upload')).toBeVisible();
      await expect(page.getByTestId('insert-image-library')).toBeVisible();
    });

    await test.step('cancel closes the dialog', async () => {
      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect(page.getByRole('dialog')).not.toBeVisible();
    });

    await test.step('Cmd/Ctrl+Shift+I shortcut also opens the dialog', async () => {
      const editor = page.locator('ngx-editor .ProseMirror');
      await editor.click();
      await expect(editor).toBeFocused();

      await pressShortcut(page, 'Shift+KeyI');
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'Insert Image' })
      ).toBeVisible();
    });

    const fileInput = page.getByTestId('insert-image-file-input');
    const insertButton = page.getByTestId('insert-image-apply');

    await test.step('uploading a file shows the cropper view', async () => {
      const buffer = dataUrlToBuffer(
        await createTestImageDataUrl(page, 'blue', 300, 200)
      );
      await fileInput.setInputFiles({
        name: 'cropper-test.png',
        mimeType: 'image/png',
        buffer,
      });

      await expect(
        page.getByRole('heading', { name: 'Crop Image' })
      ).toBeVisible();
      await expect(insertButton).toBeVisible();
    });

    await test.step('Back returns to the main Insert Image view', async () => {
      await page.getByRole('button', { name: 'Back' }).click();
      await expect(
        page.getByRole('heading', { name: 'Insert Image' })
      ).toBeVisible();
      await expect(page.getByTestId('insert-image-upload')).toBeVisible();
    });

    await test.step('uploading + Insert places the image into the document', async () => {
      const buffer = dataUrlToBuffer(
        await createTestImageDataUrl(page, 'orange', 200, 150)
      );
      await fileInput.setInputFiles({
        name: 'persist-test.png',
        mimeType: 'image/png',
        buffer,
      });

      await expect(
        page.getByRole('heading', { name: 'Crop Image' })
      ).toBeVisible();
      await expect(insertButton).toBeEnabled();
      await insertButton.click();

      await expect(page.getByRole('dialog')).not.toBeVisible();

      const editorImage = page.locator(
        'ngx-editor .ProseMirror img[data-media-id]'
      );
      await expect(editorImage.first()).toBeVisible();
    });

    await test.step('clicking the image shows resize handles', async () => {
      const pageErrors: string[] = [];
      page.on('pageerror', err => pageErrors.push(err.message));

      const editorImage = page.locator(
        'ngx-editor .ProseMirror img[data-media-id]'
      );
      await editorImage.first().click();

      // The resize handle wrapper gets the NgxEditor__Resizer--Active class
      // when the image node is selected via ProseMirror's selectNode().
      await expect(
        page.locator('ngx-editor .NgxEditor__Resizer--Active')
      ).toBeVisible();

      // Wait for any pageerror event to fire by checking after a microtask
      // flush — no fixed timeout needed since pageerror is dispatched
      // synchronously on uncaught exceptions.
      await page.evaluate(() => Promise.resolve());
      expect(pageErrors).toEqual([]);
    });

    await test.step('image persists after a full page reload', async () => {
      await page.reload();
      await page.waitForLoadState('domcontentloaded');

      await expect(page.locator('ngx-editor')).toBeVisible();

      const reloadedImage = page.locator(
        'ngx-editor .ProseMirror img[data-media-id]'
      );
      await expect(reloadedImage.first()).toBeVisible();
    });
  });

  test('the window says how large an image will be, and its file name is kept', async ({
    localPageWithProject: page,
  }) => {
    await createDocumentAndFocus(page, 'Large Image Test');

    const size = page.getByTestId('insert-image-size');
    const fullSize = page.getByTestId('insert-image-full-size');

    await test.step('a wide image is made as wide as a page needs', async () => {
      await page.getByTestId('toolbar-image').click();
      await page.getByTestId('insert-image-file-input').setInputFiles({
        name: 'Harbour map.png',
        mimeType: 'image/png',
        buffer: dataUrlToBuffer(
          await createTestImageDataUrl(page, 'teal', 4000, 3000)
        ),
      });
      await expect(size).toHaveText('Size: 2048 × 1536 pixels');
    });

    await test.step('unless its full size is kept', async () => {
      await fullSize.getByRole('checkbox').check();
      await expect(size).toHaveText('Size: 4000 × 3000 pixels');
    });

    await test.step('the frame cuts out a part of it', async () => {
      const corner = page.locator('.ngx-ic-resize.ngx-ic-bottomright');
      const { x, y } = (await corner.boundingBox())!;
      await corner.hover();
      await page.mouse.down();
      await page.mouse.move(x - 100, y - 50, { steps: 5 });
      await page.mouse.up();
      await expect(size).not.toHaveText('Size: 4000 × 3000 pixels');
    });

    await test.step('the image is inserted with the size that was shown', async () => {
      const shown = await size.innerText();
      await page.getByTestId('insert-image-apply').click();
      await expect(page.getByRole('dialog')).not.toBeVisible();

      const image = page.locator('ngx-editor .ProseMirror img[data-media-id]');
      await expect
        .poll(() =>
          image.evaluate(
            (img: HTMLImageElement) =>
              `Size: ${img.naturalWidth} × ${img.naturalHeight} pixels`
          )
        )
        .toBe(shown);
    });

    await test.step('the media library knows it by the name of its file', async () => {
      await page.getByTestId('sidebar-media-button').click();
      await expect(
        page
          .getByTestId('media-thumbnail')
          .and(page.getByAltText('Harbour map.png'))
      ).toBeVisible();
    });
  });
});
