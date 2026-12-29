/**
 * Plain http - Local Mode
 *
 * A home server opened as http://192.168.1.20:8333 is no "secure context":
 * browsers leave out crypto.randomUUID, crypto.subtle and the clipboard there.
 * These tests run on localhost, which counts as secure, so all three are taken
 * away before the app starts.
 */
import { type Page } from '@playwright/test';

import {
  createProjectWithTwoSteps,
  pressShortcut,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

/** What a page opened over plain http doesn't have. */
async function removeSecureFeatures(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Reflect.deleteProperty(Crypto.prototype, 'randomUUID');
    Reflect.deleteProperty(Crypto.prototype, 'subtle');
    Reflect.deleteProperty(Navigator.prototype, 'clipboard');
  });
}

/** A small picture, as the file inputs take it. */
async function picture(page: Page): Promise<{
  name: string;
  mimeType: string;
  buffer: Buffer;
}> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 150;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'teal';
    context.fillRect(0, 0, 200, 150);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return {
    name: 'harbour.png',
    mimeType: 'image/png',
    buffer: Buffer.from(base64, 'base64'),
  };
}

async function createElement(
  page: Page,
  type: string,
  name: string
): Promise<void> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId(`element-type-${type}`).click();
  await page.getByTestId('element-name-input').fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(page.getByTestId(`element-${name}`)).toBeVisible();
}

test.describe('Plain http', () => {
  test('pictures, comments, versions and publish plans can be made', async ({
    localPage: page,
  }) => {
    await removeSecureFeatures(page);
    await page.goto('/');
    expect(
      await page.evaluate(() => [
        typeof (crypto.subtle as unknown),
        typeof (navigator.clipboard as unknown),
      ])
    ).toEqual(['undefined', 'undefined']);

    await test.step('a project and a chapter', async () => {
      await createProjectWithTwoSteps(page, 'Harbour', 'plain-http');
      await createElement(page, 'item', 'Chapter');
      await page.locator('ngx-editor .ProseMirror').click();
      await page.keyboard.insertText('Nobody had told her.');
    });

    const prose = page.locator('ngx-editor .ProseMirror');

    await test.step('a comment', async () => {
      await prose.locator('p').first().click({ clickCount: 3 });
      await pressShortcut(page, 'Alt+m');
      await page.getByTestId('comment-text-input').fill('Which harbour?');
      await page.getByTestId('submit-comment-btn').click();
      await expect(prose.locator('[data-comment-id]')).toHaveCount(1);
    });

    await test.step('a picture in the text', async () => {
      await page.getByTestId('toolbar-image').click();
      await page
        .getByTestId('insert-image-file-input')
        .setInputFiles(await picture(page));
      await page.getByTestId('insert-image-apply').click();
      await expect(prose.locator('img[data-media-id]')).toBeVisible();
    });

    await test.step('a version', async () => {
      await page.getByTestId('toolbar-snapshots').click();
      await page.getByTestId('create-snapshot-btn').click();
      const name = page.getByTestId('snapshot-name-input');
      await name.click();
      await name.fill('First draft');
      await expect(name).toHaveValue('First draft');
      await page.getByTestId('create-snapshot-submit-btn').click();
      await expect(page.getByTestId('snapshot-name')).toContainText(
        'First draft'
      );
      await page.getByTestId('close-snapshots-dialog').click();
    });

    await test.step('a picture of a character', async () => {
      await createElement(page, 'character-v1', 'Ada');
      await page.getByTestId('nav-identity').click();
      await page.getByTestId('identity-set-image').click();
      await page
        .locator('#worldbuilding-image-file-input')
        .setInputFiles(await picture(page));
      await page.getByRole('button', { name: /apply/i }).click();
      await expect(page.getByTestId('identity-clear-image')).toBeVisible();
    });

    await test.step('a publish plan', async () => {
      await page.getByTestId('sidebar-publishing-button').click();
      await page.getByTestId('create-publish-plan-button').click();
      await expect(page.getByTestId('publish-plan-container')).toBeVisible();
    });
  });
});
