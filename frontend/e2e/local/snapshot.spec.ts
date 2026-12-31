/**
 * Snapshot Tests - Local Mode
 *
 * Verifies snapshot functionality (create, restore, delete) for both
 * document elements and worldbuilding elements in local mode.
 *
 * Snapshots are accessed via a history icon in the toolbar that opens
 * a dialog (rather than being embedded in the meta panel).
 *
 * Consolidated from 6 individual tests into 3 grouped tests using
 * `test.step()`. Each grouped test owns one element so snapshot list
 * state stays predictable.
 */
import { type Page } from '@playwright/test';

import { openProjectFromGrid, pressShortcut } from '../common/test-helpers';
import { expect, test } from './fixtures';
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function openProject(page: Page): Promise<void> {
  await openProjectFromGrid(page);
  await expect(page).toHaveURL(/\/.+\/.+/);
}

async function createElement(
  page: Page,
  type: 'item' | 'character-v1' | 'location-v1',
  name: string
): Promise<void> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId(`element-type-${type}`).click();
  await page.getByTestId('element-name-input').fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(page.getByTestId(`element-${name}`)).toBeVisible();
  await page.getByTestId(`element-${name}`).click();
}

async function openSnapshotsDialog(page: Page): Promise<void> {
  const snapshotsButton = page.getByTestId('toolbar-snapshots');
  await snapshotsButton.click();
  await expect(page.getByTestId('create-snapshot-btn')).toBeVisible();
}

async function createSnapshot(page: Page, name: string): Promise<void> {
  await page.getByTestId('create-snapshot-btn').click();
  const nameInput = page.getByTestId('snapshot-name-input');
  await expect(nameInput).toBeVisible();
  await nameInput.click();
  await nameInput.fill(name);
  await expect(nameInput).toHaveValue(name);
  await page.getByTestId('create-snapshot-submit-btn').click();
  await expect(nameInput).not.toBeVisible();
}

async function closeSnapshotsDialog(page: Page): Promise<void> {
  await page.getByTestId('close-snapshots-dialog').click();
  await expect(page.getByTestId('close-snapshots-dialog')).not.toBeVisible();
}

/**
 * Wait until the worldbuilding editor's debounced save has flushed by
 * polling every `local:worldbuilding:*` database for the given
 * value (Yjs persists updates verbatim, so the value appears as a UTF-8
 * substring once written).
 */
async function waitForWorldbuildingPersisted(
  page: Page,
  value: string
): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(async needle => {
        const names = (await indexedDB.databases())
          .map(db => db.name)
          .filter(
            (n): n is string => !!n && n.startsWith('local:worldbuilding:')
          );
        const decoder = new TextDecoder('utf-8');
        for (const name of names) {
          const open = indexedDB.open(name);
          try {
            const db = await new Promise<IDBDatabase>((resolve, reject) => {
              open.onsuccess = () => resolve(open.result);
              open.onerror = () =>
                reject(open.error ?? new Error('open failed'));
            });
            const store = db
              .transaction('updates', 'readonly')
              .objectStore('updates');
            const records = await new Promise<Uint8Array[]>(
              (resolve, reject) => {
                const req = store.getAll();
                req.onsuccess = () => resolve(req.result as Uint8Array[]);
                req.onerror = () => reject(req.error ?? new Error('get'));
              }
            );
            db.close();
            if (records.some(r => decoder.decode(r).includes(needle))) {
              return true;
            }
          } catch {
            // Database may not have an updates store yet — keep polling.
          }
        }
        return false;
      }, value)
    )
    .toBe(true);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

/**
 * Asserts that the dialog containing the given test id fits the phone
 * viewport: the overlay pane stays inside the screen bounds and the
 * dialog surface needs no horizontal scrolling (content is never wider
 * than the dialog itself).
 */
async function expectDialogFitsViewport(
  page: Page,
  testId: string
): Promise<void> {
  const fit = await page.evaluate(tid => {
    const origin = document.querySelector(`[data-testid="${tid}"]`);
    const pane = origin?.closest<HTMLElement>('.cdk-overlay-pane');
    const surface = pane?.querySelector<HTMLElement>('.mat-mdc-dialog-surface');
    if (!pane || !surface) return null;
    const rect = pane.getBoundingClientRect();
    return {
      paneWithinViewport: rect.left >= 0 && rect.right <= window.innerWidth,
      surfaceWidth: surface.clientWidth,
      surfaceScrollWidth: surface.scrollWidth,
    };
  }, testId);
  expect(fit).not.toBeNull();
  expect(fit!.paneWithinViewport).toBe(true);
  expect(fit!.surfaceScrollWidth).toBeLessThanOrEqual(fit!.surfaceWidth + 1);
}

test.describe('Document Snapshots', () => {
  test('create, restore, and delete a snapshot for a document element', async ({
    localPageWithProject: page,
  }) => {
    await openProject(page);
    await createElement(page, 'item', 'Doc Snapshot Test');

    const editor = page.locator('.ProseMirror[contenteditable="true"]');
    await expect(editor).toBeVisible();
    await editor.click();
    await editor.fill('Original content before snapshot.');
    await expect(
      page.getByTestId('document-sync-status').getByTestId('document-sync-dot')
    ).toHaveClass(/local/);

    await test.step('create snapshot is listed and clears empty state', async () => {
      await openSnapshotsDialog(page);
      await expect(page.getByText('No snapshots yet')).toBeVisible();

      await createSnapshot(page, 'Original');

      const snapshotItem = page.locator('[data-testid^="snapshot-"]').first();
      await expect(snapshotItem).toBeVisible();
      await expect(snapshotItem.getByTestId('snapshot-name')).toContainText(
        'Original'
      );
      await expect(page.getByText('No snapshots yet')).not.toBeVisible();

      await closeSnapshotsDialog(page);
    });

    await test.step('restoring a snapshot reverts editor content', async () => {
      await editor.click();
      await page.keyboard.press('Control+A');
      await page.keyboard.type('Modified content after snapshot.');
      await expect(editor).toContainText('Modified content after snapshot.');
      await expect(
        page
          .getByTestId('document-sync-status')
          .getByTestId('document-sync-dot')
      ).toHaveClass(/local/);

      await openSnapshotsDialog(page);

      const snapshotItem = page.locator('[data-testid^="snapshot-"]').first();
      await snapshotItem.locator('[data-testid^="snapshot-menu-"]').click();
      await page.locator('[data-testid^="restore-snapshot-"]').click();

      await expect(page.getByTestId('confirm-restore-btn')).toBeVisible();
      await expect(page.locator('app-restore-snapshot-dialog')).toContainText(
        'Undo brings your current text back'
      );
      await page.getByTestId('confirm-restore-btn').click();
      await expect(page.getByTestId('confirm-restore-btn')).not.toBeVisible();

      // Snapshots dialog auto-closes on successful restore.
      await expect(
        page.getByTestId('close-snapshots-dialog')
      ).not.toBeVisible();

      await expect(editor).toContainText('Original content before snapshot.');
    });

    await test.step('Undo brings back what the restore has replaced', async () => {
      await editor.click();
      await pressShortcut(page, 'z');
      await expect(editor).toHaveText('Modified content after snapshot.');
      await pressShortcut(page, 'y');
      await expect(editor).toHaveText('Original content before snapshot.');
    });

    await test.step('deleting the snapshot removes it and restores empty state', async () => {
      await openSnapshotsDialog(page);

      const snapshotItem = page.locator('[data-testid^="snapshot-"]').first();
      await expect(snapshotItem).toBeVisible();
      await snapshotItem.locator('[data-testid^="snapshot-menu-"]').click();
      await page.locator('[data-testid^="delete-snapshot-"]').click();

      await expect(page.getByTestId('confirm-delete-button')).toBeVisible();
      await page.getByTestId('confirm-delete-button').click();
      await expect(page.getByTestId('confirm-delete-button')).not.toBeVisible();

      await expect(snapshotItem).not.toBeVisible();
      await expect(page.getByText('No snapshots yet')).toBeVisible();

      await closeSnapshotsDialog(page);
    });
  });
});

test.describe('Worldbuilding Snapshots', () => {
  test('create and restore a snapshot for a worldbuilding element', async ({
    localPageWithProject: page,
  }) => {
    await openProject(page);
    await createElement(page, 'location-v1', 'Test Location');

    // Open the first non-meta schema tab so the form fields are visible.
    const firstSchemaTab = page
      .locator(
        '[data-testid^="nav-"]:not([data-testid="nav-identity"]):not([data-testid="nav-relationships"]):not([data-testid="nav-media"]):not([data-testid="nav-styling"])'
      )
      .first();
    await firstSchemaTab.click();

    const summaryField = page.getByRole('textbox', { name: 'Summary' });
    await expect(summaryField).toBeVisible();
    await summaryField.fill(
      'A beautiful mountain village nestled in the Alps.'
    );
    // Wait for the debounced save to reach persistence before snapshotting.
    await waitForWorldbuildingPersisted(
      page,
      'A beautiful mountain village nestled in the Alps.'
    );

    await test.step('create snapshot is listed', async () => {
      await openSnapshotsDialog(page);
      await expect(page.getByText('No snapshots yet')).toBeVisible();

      await createSnapshot(page, 'Original Location');

      const snapshotItem = page.locator('[data-testid^="snapshot-"]').first();
      await expect(snapshotItem.getByTestId('snapshot-name')).toContainText(
        'Original Location'
      );
      await expect(page.getByText('No snapshots yet')).not.toBeVisible();

      await closeSnapshotsDialog(page);
    });

    await test.step('restoring reverts the worldbuilding field', async () => {
      await summaryField.clear();
      await summaryField.fill('A destroyed wasteland.');
      await expect(summaryField).toHaveValue('A destroyed wasteland.');
      // Wait for the debounced save to reach persistence before restoring.
      await waitForWorldbuildingPersisted(page, 'A destroyed wasteland.');

      await openSnapshotsDialog(page);

      const snapshotItem = page.locator('[data-testid^="snapshot-"]').first();
      await snapshotItem.locator('[data-testid^="snapshot-menu-"]').click();
      await page.locator('[data-testid^="restore-snapshot-"]').click();

      await expect(page.getByTestId('confirm-restore-btn')).toBeVisible();
      await page.getByTestId('confirm-restore-btn').click();
      await expect(page.getByTestId('confirm-restore-btn')).not.toBeVisible();

      await expect(
        page.getByTestId('close-snapshots-dialog')
      ).not.toBeVisible();

      await expect(summaryField).toHaveValue(
        'A beautiful mountain village nestled in the Alps.'
      );
    });
  });

  test('editing one field after a restore keeps the rest of its section', async ({
    localPageWithProject: page,
  }) => {
    await openProject(page);
    await createElement(page, 'character-v1', 'Restored Character');
    await page.getByTestId('nav-appearance').click();

    const height = page.getByRole('textbox', { name: 'Height' });
    const weight = page.getByRole('textbox', { name: 'Weight' });
    await height.fill('Six feet tall');
    await weight.fill('Eighty kilos');
    await waitForWorldbuildingPersisted(page, 'Eighty kilos');

    await openSnapshotsDialog(page);
    await createSnapshot(page, 'Original Character');
    const snapshotItem = page.locator('[data-testid^="snapshot-"]').first();
    await snapshotItem.locator('[data-testid^="snapshot-menu-"]').click();
    await page.locator('[data-testid^="restore-snapshot-"]').click();
    await page.getByTestId('confirm-restore-btn').click();
    await expect(page.getByTestId('close-snapshots-dialog')).not.toBeVisible();
    await expect(height).toHaveValue('Six feet tall');

    await weight.fill('Ninety kilos');
    await waitForWorldbuildingPersisted(page, 'Ninety kilos');

    // Reopen the character, so the fields show what was stored.
    await page.reload();
    await page.getByTestId('nav-appearance').click();
    await expect(weight).toHaveValue('Ninety kilos');
    await expect(height).toHaveValue('Six feet tall');
  });
});

test.describe('Auto-Snapshots', () => {
  test('auto-creates a snapshot when navigating away with edits', async ({
    localPageWithProject: page,
  }) => {
    await openProject(page);
    await createElement(page, 'item', 'Auto Snapshot Doc');

    const editor = page.locator('.ProseMirror[contenteditable="true"]');
    await expect(editor).toBeVisible();
    await editor.click();
    // keyboard.type triggers real input events through ProseMirror's Yjs binding,
    // which is what marks the doc dirty for auto-snapshot creation.
    await page.keyboard.type('Content that should trigger an auto-snapshot.');
    // The local sync dot reflects the same ydoc update stream that
    // AutoSnapshotService uses to mark the element dirty, so reaching it
    // means markDirty has run.
    await expect(
      page.getByTestId('document-sync-status').getByTestId('document-sync-dot')
    ).toHaveClass(/local/);

    // Use the in-app exit button (router.navigate) so canDeactivate runs:
    // the auto-snapshot is made there, before the project is destroyed.
    await page.getByTestId('sidebar-exit-button').click();
    await page.waitForURL('/');

    await openProjectFromGrid(page);
    await expect(page).toHaveURL(/\/.+\/.+/);
    await page.getByTestId('element-Auto Snapshot Doc').click();

    await openSnapshotsDialog(page);

    const snapshotItem = page.locator('[data-testid^="snapshot-"]').first();
    await expect(snapshotItem).toBeVisible();
    await expect(snapshotItem.getByTestId('snapshot-name')).toContainText(
      'Auto-save'
    );

    await closeSnapshotsDialog(page);
  });

  test('brings back a character from its automatic snapshot', async ({
    localPageWithProject: page,
  }) => {
    const height = page.getByTestId('field-input-appearance.height');
    const openHeight = async () => {
      await page.getByTestId('element-Auto Snapshot Character').click();
      await page.getByTestId('nav-appearance').click();
      await expect(height).toBeVisible();
    };
    await openProject(page);
    await createElement(page, 'character-v1', 'Auto Snapshot Character');
    await openHeight();
    await height.fill('Six feet tall');
    await waitForWorldbuildingPersisted(page, 'Six feet tall');
    await page.getByTestId('sidebar-exit-button').click();
    await page.waitForURL('/');

    await openProject(page);
    await openHeight();
    // "Tall" alone is also a word of the template, which is stored with it
    await height.fill('Five feet tall');
    await waitForWorldbuildingPersisted(page, 'Five feet tall');
    await openSnapshotsDialog(page);
    const snapshotItem = page.locator('[data-testid^="snapshot-"]').first();
    await expect(snapshotItem.getByTestId('snapshot-name')).toContainText(
      'Auto-save'
    );
    await snapshotItem.locator('[data-testid^="snapshot-menu-"]').click();
    await page.locator('[data-testid^="restore-snapshot-"]').click();
    await page.getByTestId('confirm-restore-btn').click();
    await expect(page.getByTestId('close-snapshots-dialog')).not.toBeVisible();
    await expect(height).toHaveValue('Six feet tall');
  });
});

test.describe('Mobile Layout', () => {
  /**
   * Regression test: the snapshot dialogs used to hardcode a 450px
   * min-width on their content, overflowing phone viewports where
   * Material caps the dialog pane at calc(100vw - 32px).
   *
   * Setup runs at the default desktop viewport so project/element
   * creation is unaffected; the viewport is then shrunk to a phone
   * size (390px, iPhone 14 class) before opening the dialogs.
   */
  test('snapshot list, create and restore dialogs fit a phone viewport', async ({
    localPageWithProject: page,
  }) => {
    await openProject(page);
    await createElement(page, 'item', 'Mobile Fit Test');

    const editor = page.locator('.ProseMirror[contenteditable="true"]');
    await expect(editor).toBeVisible();
    await editor.click();
    await editor.fill('Content to snapshot for the mobile layout test.');

    await openSnapshotsDialog(page);
    await createSnapshot(page, 'Mobile Fit Snapshot');
    await closeSnapshotsDialog(page);

    await page.setViewportSize({ width: 390, height: 844 });

    await test.step('snapshot list fits the viewport', async () => {
      await openSnapshotsDialog(page);

      const snapshotItem = page.locator('[data-testid^="snapshot-"]').first();
      await expect(snapshotItem).toBeVisible();
      await expectDialogFitsViewport(page, 'create-snapshot-btn');
    });

    await test.step('restore snapshot dialog fits the viewport', async () => {
      const snapshotItem = page.locator('[data-testid^="snapshot-"]').first();
      await snapshotItem.locator('[data-testid^="snapshot-menu-"]').click();
      await page.locator('[data-testid^="restore-snapshot-"]').click();

      await expect(page.getByTestId('confirm-restore-btn')).toBeVisible();
      await expectDialogFitsViewport(page, 'confirm-restore-btn');

      await page.getByTestId('cancel-restore-btn').click();
      await expect(page.getByTestId('confirm-restore-btn')).not.toBeVisible();
    });

    await test.step('create snapshot dialog fits the viewport', async () => {
      await page.getByTestId('create-snapshot-btn').click();

      await expect(page.getByTestId('snapshot-name-input')).toBeVisible();
      await expectDialogFitsViewport(page, 'snapshot-name-input');

      await page.getByTestId('cancel-snapshot-btn').click();
      await expect(page.getByTestId('snapshot-name-input')).not.toBeVisible();
    });

    await test.step('open list still fits an iPhone SE-class viewport', async () => {
      // The list dialog is open while the viewport shrinks, so this also
      // covers a live resize/orientation flip.
      await page.setViewportSize({ width: 320, height: 568 });
      await expectDialogFitsViewport(page, 'create-snapshot-btn');
    });

    await closeSnapshotsDialog(page);
  });
});
