/**
 * Tags CRUD E2E Tests - Online Mode
 *
 * Tests tag creation, editing, deletion, dialog interactions, and persistence
 * within the Project Settings > Tags tab using the real backend.
 *
 * NOTE: All scenarios are exercised against a single project created once via
 * the `authenticatedPage` fixture. Each scenario lives in `test.step()` so it
 * is independently reported by Playwright while sharing the (expensive) auth +
 * project-creation setup. Steps are ordered so each one leaves the tag list in
 * a known clean state before the next runs.
 */
import { readFile } from 'node:fs/promises';

import JSZip from 'jszip';

import {
  createProjectWithTwoSteps,
  fillTagDialog,
  openTagDialog,
} from '../common/test-helpers';
import { expect, type Page, test } from './fixtures';

function getProjectBaseUrl(page: Page): string {
  const pathParts = new URL(page.url()).pathname.split('/').filter(Boolean);
  return `/${pathParts.slice(0, 2).join('/')}`;
}

async function navigateToTagsTab(
  page: Page,
  projectBaseUrl: string
): Promise<void> {
  await page.goto(`${projectBaseUrl}/settings`);
  await expect(page.getByTestId('settings-tab-content')).toBeVisible();
  await page.getByTestId('nav-tags').click();
  await expect(page.getByTestId('tags-tab')).toBeVisible();
}

function uniqueName(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Find the tag row by name and return its locator */
function tagRowByName(page: Page, name: string) {
  return page
    .locator('[data-testid^="tag-row-"]')
    .filter({ hasText: name })
    .first();
}

/** Create a tag inline and assert it appears. Returns the name used. */
async function createTag(page: Page, prefix: string): Promise<string> {
  const tagName = uniqueName(prefix);
  await openTagDialog(page);
  await fillTagDialog(page, tagName, 0, 0);
  await page.getByTestId('tag-dialog-save').click();
  await expect(page.getByTestId('tag-dialog-content')).not.toBeVisible();
  await expect(tagRowByName(page, tagName)).toBeVisible();
  return tagName;
}

/** Delete a tag by name and assert it's gone. */
async function deleteTag(page: Page, name: string): Promise<void> {
  await tagRowByName(page, name)
    .locator('[data-testid="delete-tag-button"]')
    .click();
  await expect(page.getByTestId('confirm-delete-button')).toBeVisible();
  await page.getByTestId('confirm-delete-button').click();
  await expect(tagRowByName(page, name)).not.toBeVisible();
}

/** Export the project from its settings; returns the names of the tags in it. */
async function exportedTags(page: Page): Promise<string[]> {
  await page.getByTestId('nav-actions').click();
  const downloading = page.waitForEvent('download');
  await page.getByTestId('export-project-button').click();
  const path = await (await downloading).path();
  const zip = await JSZip.loadAsync(await readFile(path));
  const tags = await zip.file('tags.json')?.async('string');
  return (JSON.parse(tags ?? '[]') as { name: string }[]).map(tag => tag.name);
}

test.describe('Tags Tab', () => {
  test('tag CRUD lifecycle and persistence', async ({
    authenticatedPage: page,
  }) => {
    // ---- One-time setup: project + navigation to tags tab --------------------
    await page.goto('/');
    const slug = `tags-test-${Date.now()}`;
    await createProjectWithTwoSteps(page, 'Tags Test Project', slug);
    const projectBaseUrl = getProjectBaseUrl(page);
    await navigateToTagsTab(page, projectBaseUrl);

    // ---- Create -------------------------------------------------------------
    let createdTag = '';
    await test.step('creates a new tag and shows it in the list', async () => {
      createdTag = await createTag(page, 'MyTag');
      await expect(page.getByTestId('tags-list')).toBeVisible();
    });

    await test.step('cancels tag creation without adding a tag', async () => {
      const initialCount = await page
        .locator('[data-testid^="tag-row-"]')
        .count();

      await openTagDialog(page);
      await fillTagDialog(page, uniqueName('CancelledTag'), 1, 3);
      await page.getByTestId('tag-dialog-cancel').click();

      await expect(page.getByTestId('tag-dialog-content')).not.toBeVisible();
      const finalCount = await page
        .locator('[data-testid^="tag-row-"]')
        .count();
      expect(finalCount).toBe(initialCount);
    });

    // ---- Edit ---------------------------------------------------------------
    let editedName = '';
    await test.step('edits an existing tag name', async () => {
      const originalName = createdTag;
      await tagRowByName(page, originalName)
        .locator('[data-testid="edit-tag-button"]')
        .click();
      await expect(page.getByTestId('tag-dialog-content')).toBeVisible();

      editedName = uniqueName('RevisedName');
      const nameInput = page.getByTestId('tag-name-input');
      // The dialog seeds the input's DOM value asynchronously (queueMicrotask
      // in ngAfterViewInit). Wait for the seed to land before filling, or the
      // seed can interleave with fill()'s select-all + insert and concatenate.
      await expect(nameInput).toHaveValue(originalName);
      await nameInput.fill(editedName);
      await expect(nameInput).toHaveValue(editedName);
      await expect(page.getByTestId('tag-dialog-save')).toBeEnabled();
      await page.getByTestId('tag-dialog-save').click();

      await expect(page.getByTestId('tag-dialog-content')).not.toBeVisible();
      await expect(tagRowByName(page, editedName)).toBeVisible();
      await expect(tagRowByName(page, originalName)).not.toBeVisible();
    });

    await test.step('cancels editing without applying changes', async () => {
      await tagRowByName(page, editedName)
        .locator('[data-testid="edit-tag-button"]')
        .click();
      await expect(page.getByTestId('tag-dialog-content')).toBeVisible();

      // Wait for the async DOM seed before filling (see edit step above).
      await expect(page.getByTestId('tag-name-input')).toHaveValue(editedName);
      await page.getByTestId('tag-name-input').fill(uniqueName('ChangedName'));
      await page.getByTestId('tag-dialog-cancel').click();

      await expect(page.getByTestId('tag-dialog-content')).not.toBeVisible();
      await expect(tagRowByName(page, editedName)).toBeVisible();
    });

    // ---- Delete -------------------------------------------------------------
    await test.step('keeps a tag when deletion is cancelled, deletes it once confirmed', async () => {
      const tagName = await createTag(page, 'Deletable');
      const tagRows = page.locator('[data-testid^="tag-row-"]');
      const tagCountBefore = await tagRows.count();

      await tagRowByName(page, tagName)
        .locator('[data-testid="delete-tag-button"]')
        .click();
      await expect(page.getByTestId('confirm-delete-button')).toBeVisible();
      await page.getByTestId('cancel-dialog-button').click();
      await expect(page.getByTestId('confirm-delete-button')).not.toBeVisible();
      await expect(tagRowByName(page, tagName)).toBeVisible();

      await deleteTag(page, tagName);
      await expect(tagRows).toHaveCount(tagCountBefore - 1);
    });

    // ---- Persistence --------------------------------------------------------
    await test.step('persists tags after navigating away and back', async () => {
      const tagName = await createTag(page, 'Persistent');
      await navigateToTagsTab(page, projectBaseUrl);
      await expect(page.getByTestId('tags-list')).toBeVisible();
      await expect(tagRowByName(page, tagName)).toBeVisible();
    });

    // ---- Export -------------------------------------------------------------
    await test.step('puts a new tag into the next export, not only the first of a visit', async () => {
      expect(await exportedTags(page)).toContain(editedName);

      await page.getByTestId('nav-tags').click();
      const tagName = await createTag(page, 'Exported');

      expect(await exportedTags(page)).toContain(tagName);
    });
  });
});
