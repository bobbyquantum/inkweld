/**
 * Offline/Online Sync Behavior Tests - Local Mode
 *
 * Verifies three critical sync behaviors:
 *
 * 1. In offline mode, element tree, documents, and worldbuilding elements
 *    are always available (persisted via IndexedDB with Yjs).
 *
 * 2. When elements are created (offline or online-first), the initial
 *    document data is stored locally in the browser's IndexedDB.
 *
 * 3. If a document reference exists in the element tree but its content
 *    was never synced to IndexedDB (e.g., another user added it remotely
 *    and we lost connection before the content arrived), we can detect
 *    that the document is unavailable locally.
 *
 * All tests run in pure local mode — any API/WebSocket request fails the test.
 *
 * NOTE: Steps share a project per `test()`, so the project-open cost is paid
 * once per group. Each step uses uniquely-named elements to avoid collisions.
 */

import { type Page } from '@playwright/test';

import { documentDbName, openProjectFromGrid } from '../common/test-helpers';
import { expect, test } from './fixtures';
// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * List all IndexedDB database names in the browser context.
 */
async function listIndexedDBDatabases(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    if (typeof indexedDB.databases === 'function') {
      const dbs = await indexedDB.databases();
      return dbs.map(db => db.name).filter((n): n is string => n != null);
    }
    return [];
  });
}

/** Wait for an IndexedDB database of this name to exist. */
async function expectDatabase(page: Page, name: string): Promise<void> {
  await expect.poll(() => listIndexedDBDatabases(page)).toContain(name);
}

/**
 * Create a document element and wait for it to appear in the tree.
 */
async function createDocumentElement(page: Page, name: string) {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-item').click();
  const nameInput = page.getByTestId('element-name-input');
  await nameInput.waitFor({ state: 'visible' });
  await nameInput.fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(page.getByTestId(`element-${name}`)).toBeVisible();
}

/**
 * Create a worldbuilding character element and wait for it to appear.
 */
async function createCharacterElement(page: Page, name: string) {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-character-v1').click();
  const nameInput = page.getByTestId('element-name-input');
  await nameInput.waitFor({ state: 'visible' });
  await nameInput.fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(page.getByTestId(`element-${name}`)).toBeVisible();
}

/**
 * Create a worldbuilding location element and wait for it to appear.
 */
async function createLocationElement(page: Page, name: string) {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-location-v1').click();
  const nameInput = page.getByTestId('element-name-input');
  await nameInput.waitFor({ state: 'visible' });
  await nameInput.fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(page.getByTestId(`element-${name}`)).toBeVisible();
}

/**
 * Create a folder element and wait for it to appear.
 */
async function createFolderElement(page: Page, name: string) {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-folder').click();
  const nameInput = page.getByTestId('element-name-input');
  await nameInput.waitFor({ state: 'visible' });
  await nameInput.fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(page.getByTestId(`element-${name}`)).toBeVisible();
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Offline Availability
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Offline Mode - Element Availability', () => {
  test.slow();

  test('element tree, documents, worldbuilding, folders are all available offline', async ({
    localPageWithProject: page,
  }) => {
    await openProjectFromGrid(page);
    await page.waitForURL(/\/.+\/.+/);

    await test.step('element tree shows default README', async () => {
      await expect(page.getByTestId('project-tree')).toBeVisible();
      await expect(page.getByTestId('element-README')).toBeVisible();
    });

    await test.step('create and open a document element offline', async () => {
      await createDocumentElement(page, 'Offline Document');
      await page.getByTestId('element-Offline Document').click();
      await expect(page).toHaveURL(/document\/.+/);

      const editor = page
        .getByTestId('document-editor')
        .locator('[contenteditable="true"]');
      await expect(editor).toBeVisible();

      await editor.click();
      await page.keyboard.insertText('Hello offline world');
      await expect(editor).toContainText('Hello offline world');
    });

    await test.step('its content is stored in IndexedDB, with no warning or server stats', async () => {
      const elementId = new URL(page.url()).pathname.split('/').pop()!;
      await expectDatabase(
        page,
        await documentDbName(page, `testuser:test-project:${elementId}`)
      );
      await expect(
        page.getByTestId('unsynchronized-document-warning')
      ).toHaveCount(0);

      // Hovering the sync status loads document stats from a server when there
      // is one; the fixture fails the test if that is tried here.
      await page.getByTestId('document-sync-status').hover();
      await expect(
        page
          .getByTestId('sidebar-connection-status')
          .getByTestId('connection-strap')
      ).toHaveCount(0);
    });

    await test.step('create and open a worldbuilding character offline', async () => {
      await createCharacterElement(page, 'Offline Character');
      await page.getByTestId('element-Offline Character').click();
      await expect(page).toHaveURL(/worldbuilding\/.+/);
      await expect(page.getByTestId('worldbuilding-editor')).toBeVisible();

      const elementId = new URL(page.url()).pathname.split('/').pop()!;
      await expectDatabase(
        page,
        `local:worldbuilding:testuser:test-project:${elementId}`
      );
      await expect(
        page.getByTestId('unsynchronized-document-warning')
      ).toHaveCount(0);
    });

    await test.step('create and open a worldbuilding location offline', async () => {
      await createLocationElement(page, 'Offline Location');
      await page.getByTestId('element-Offline Location').click();
      await expect(page).toHaveURL(/worldbuilding\/.+/);
      await expect(page.getByTestId('worldbuilding-editor')).toBeVisible();
    });

    await test.step('create and open a folder element offline', async () => {
      await createFolderElement(page, 'Offline Folder');
      await page.getByTestId('element-Offline Folder').click();
      await expect(page).toHaveURL(/folder\/.+/);
      await expectDatabase(page, 'local:testuser:test-project:elements');
    });

    await test.step('document content is retained after navigating away and back', async () => {
      await createDocumentElement(page, 'Persistent Doc');
      await page.getByTestId('element-Persistent Doc').click();
      await expect(page).toHaveURL(/document\/.+/);

      const editor = page
        .getByTestId('document-editor')
        .locator('[contenteditable="true"]');
      await expect(editor).toBeVisible();
      await editor.click();
      await page.keyboard.insertText('Persistent content here');
      await expect(editor).toContainText('Persistent content here');

      await page.getByTestId('toolbar-home-button').click();
      await page.getByTestId('element-Persistent Doc').click();
      await expect(page).toHaveURL(/document\/.+/);

      const editorAgain = page
        .getByTestId('document-editor')
        .locator('[contenteditable="true"]');
      await expect(editorAgain).toContainText('Persistent content here');
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Documents Whose Content Is Missing Locally
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Unsynchronized Document Detection', () => {
  test.slow();

  test('a document whose local database is gone opens as an empty editor', async ({
    localPageWithProject: page,
  }) => {
    await openProjectFromGrid(page);
    await page.waitForURL(/\/.+\/.+/);

    await test.step('opening a doc with no IndexedDB shows empty editor', async () => {
      await createDocumentElement(page, 'Phantom Test');
      await page.getByTestId('element-Phantom Test').click();
      await expect(page).toHaveURL(/document\/.+/);

      const elementId = new URL(page.url()).pathname.split('/').pop()!;
      const expectedDocDb = await documentDbName(
        page,
        `testuser:test-project:${elementId}`
      );

      const editor = page
        .getByTestId('document-editor')
        .locator('[contenteditable="true"]');
      await expect(editor).toBeVisible();
      await editor.click();
      await page.keyboard.insertText('Original content');

      await expectDatabase(page, expectedDocDb);

      await page.getByTestId('toolbar-home-button').click();
      await expect(page.getByTestId('element-Phantom Test')).toBeVisible();

      await page.evaluate(async (docId: string) => {
        await new Promise<void>((resolve, reject) => {
          const req = indexedDB.deleteDatabase(docId);
          req.onsuccess = () => resolve();
          req.onerror = () => reject(new Error(String(req.error)));
        });
      }, expectedDocDb);

      await page.getByTestId('element-Phantom Test').click();
      await expect(page).toHaveURL(/document\/.+/);

      const editorAfter = page
        .getByTestId('document-editor')
        .locator('[contenteditable="true"]');
      await expect(editorAfter).toBeVisible();
      await expect(editorAfter).not.toContainText('Original content');
    });
  });
});
