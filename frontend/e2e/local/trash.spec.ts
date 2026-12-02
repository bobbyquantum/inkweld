/**
 * Trash Tests - Local Mode
 *
 * Deleting from the project tree moves the element, with everything in it,
 * to the Trash: no confirmation, and an Undo in the snackbar that puts it
 * back exactly where it was. The Trash page restores items and deletes them
 * for good (that one asks first). The Trash survives a reload.
 *
 * One grouped test on the worldbuilding-demo project, whose "Chronicles"
 * folder holds a seeded entry.
 */
import { type Page } from '@playwright/test';

import { createProjectWithTwoSteps } from '../common/test-helpers';
import { expect, test } from './fixtures';

const SLUG = 'trash-lifecycle';
const FOLDER = 'Chronicles';

/** The names of the tree rows, top to bottom. */
async function treeOrder(page: Page): Promise<string[]> {
  const ids = await page
    .getByRole('treeitem')
    .evaluateAll(rows => rows.map(row => row.getAttribute('data-testid')));
  return ids.filter((id): id is string => !!id);
}

/** Right-click a tree row and choose Move to Trash. */
async function moveToTrash(page: Page, name: string): Promise<void> {
  await page.getByTestId(`element-${name}`).click({ button: 'right' });
  await page.getByTestId('context-menu').waitFor({ state: 'visible' });
  await page.getByTestId('context-menu-move-to-trash').click();
}

const snackBar = (page: Page) => page.locator('mat-snack-bar-container');

test.describe('Trash', () => {
  test('move to Trash, Undo, restore and delete permanently', async ({
    localPage: page,
  }) => {
    await page.goto('/');
    await page.getByTestId('empty-state').waitFor({ state: 'visible' });
    await createProjectWithTwoSteps(
      page,
      'Trash Lifecycle',
      SLUG,
      undefined,
      'worldbuilding-demo'
    );
    await page.getByTestId(`element-${FOLDER}`).waitFor({ state: 'visible' });
    const original = await treeOrder(page);

    await test.step('delete moves the folder to the Trash without asking', async () => {
      await moveToTrash(page, FOLDER);

      await expect(page.getByTestId(`element-${FOLDER}`)).toHaveCount(0);
      await expect(page.getByTestId('confirmation-dialog')).toHaveCount(0);
      await expect(snackBar(page)).toContainText(`“${FOLDER}” moved to Trash`);
    });

    await test.step('Undo puts it back where it was', async () => {
      await snackBar(page).getByRole('button', { name: 'Undo' }).click();

      await expect(page.getByTestId(`element-${FOLDER}`)).toBeVisible();
      expect(await treeOrder(page)).toEqual(original);
    });

    await test.step('the Trash page lists it, also after a reload', async () => {
      await moveToTrash(page, FOLDER);
      await expect(page.getByTestId(`element-${FOLDER}`)).toHaveCount(0);

      await page.reload();
      await page.getByTestId('project-tree').waitFor({ state: 'visible' });
      await expect(page.getByTestId(`element-${FOLDER}`)).toHaveCount(0);

      await page.getByTestId('sidebar-trash-button').click();
      await expect(page.getByTestId('trash-tab')).toBeVisible();
      await expect(page.getByTestId('trash-item-name')).toHaveText([FOLDER]);
      await expect(page.getByTestId('trash-item-count')).toContainText(
        'inside'
      );
    });

    await test.step('Restore brings it back into the tree', async () => {
      await page.getByTestId('trash-restore-button').click();

      await expect(page.getByTestId('trash-empty-state')).toBeVisible();
      await expect(page.getByTestId(`element-${FOLDER}`)).toBeVisible();
      expect(await treeOrder(page)).toEqual(original);
    });

    await test.step('Delete permanently asks first, then empties the Trash', async () => {
      await moveToTrash(page, FOLDER);
      await expect(page.getByTestId('trash-item-name')).toHaveText([FOLDER]);

      await page.getByTestId('trash-delete-button').click();
      const dialog = page.getByTestId('confirmation-dialog');
      await expect(dialog).toContainText('cannot be undone');
      await dialog.getByTestId('confirm-delete-button').click();

      await expect(page.getByTestId('trash-empty-state')).toBeVisible();
      await expect(page.getByTestId(`element-${FOLDER}`)).toHaveCount(0);
    });
  });
});
