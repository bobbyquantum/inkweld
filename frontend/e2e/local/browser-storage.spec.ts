/**
 * Browser Storage Tests - Local Mode
 *
 * What the app does when the page goes away right after a change, while the
 * browser stores nothing (a full disk), after the system has closed its
 * databases (an iPhone does so in the background), when another window deletes
 * them, and when the user has blocked them. No browser does the later ones on
 * demand, so the page's own storage is told to.
 */
import { type Page } from '@playwright/test';

import {
  createProjectWithTwoSteps,
  DEMO_ASSETS,
  documentDbName,
  exportProjectArchive,
  getDemoAssetPath,
  waitForIndexedDBPersisted,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

/** The app asks a browser that has refused twice again after 30 s. */
const LONGEST_WAIT_MS = 31_000;

type Faults = {
  isFull: boolean;
  connections: Set<IDBDatabase>;
};
type FaultyWindow = Window & { faults: Faults };

/** The key under which a page finds which databases it can't open. */
const UNREADABLE = 'e2e-unreadable';

/** Let the test decide what becomes of the databases of the page. */
async function installFaults(page: Page): Promise<void> {
  await page.addInitScript(unreadable => {
    const faults: Faults = { isFull: false, connections: new Set() };
    (globalThis as unknown as FaultyWindow).faults = faults;

    // On a full disk a request still succeeds, and its transaction fails.
    for (const method of ['add', 'put'] as const) {
      const original = IDBObjectStore.prototype[method];
      IDBObjectStore.prototype[method] = function (value, key) {
        const request = original.call(this, value, key);
        if (faults.isFull) {
          request.addEventListener('success', () => this.transaction.abort());
        }
        return request;
      };
    }
    const commit = IDBTransaction.prototype.commit;
    IDBTransaction.prototype.commit = function () {
      if (!faults.isFull) commit.call(this);
    };

    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, version) {
      const ending = sessionStorage.getItem(unreadable);
      if (ending && name.endsWith(ending)) {
        // Broken off, this upgrade fails, and the database stays as it is
        const failing = open.call(this, name, 2 ** 40);
        failing.addEventListener('upgradeneeded', () =>
          failing.transaction?.abort()
        );
        return failing;
      }
      const request = open.call(this, name, version);
      request.addEventListener('success', () =>
        faults.connections.add(request.result)
      );
      return request;
    };
  }, UNREADABLE);
  await page.reload();
}

async function setDiskFull(page: Page, isFull: boolean): Promise<void> {
  await page.evaluate(value => {
    (globalThis as unknown as FaultyWindow).faults.isFull = value;
  }, isFull);
}

/** What Safari does when the system ends the process with the databases. */
async function closeDatabases(page: Page): Promise<number> {
  return page.evaluate(() => {
    const { connections } = (globalThis as unknown as FaultyWindow).faults;
    const count = connections.size;
    for (const connection of connections) {
      connection.close();
      connection.dispatchEvent(new Event('close'));
    }
    connections.clear();
    return count;
  });
}

const chapter = (page: Page) => page.locator('.ProseMirror');

async function openChapter(page: Page): Promise<void> {
  await page.getByTestId('element-README').click();
  await expect(chapter(page)).toBeVisible();
}

/** Write it in one piece, so that it is stored in one piece. */
async function write(page: Page, text: string): Promise<void> {
  await chapter(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText(text);
}

test.describe('Browser storage', () => {
  test('has the last letters when the page is loaded anew at once', async ({
    localPage: page,
  }) => {
    await createProjectWithTwoSteps(page, 'Last Letters', 'last-letters');
    await openChapter(page);
    await write(page, 'Before that. ');
    await expect(chapter(page)).toContainText('Before that. ');

    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const loaded = page.waitForEvent('load');
    await page.evaluate(async text => {
      for (const letter of text) {
        document.execCommand('insertText', false, letter);
        // The editor takes this one over, and it is stored by itself
        await Promise.resolve();
      }
      location.reload();
    }, letters);
    await loaded;
    await expect(chapter(page)).toContainText(`Before that. ${letters}`);
  });

  test('keeps what is written while the disk is full', async ({
    localPage: page,
  }) => {
    await page.clock.install();
    await installFaults(page);
    await createProjectWithTwoSteps(page, 'Full Disk', 'full-disk');
    await openChapter(page);
    const bar = page.getByTestId('not-saved-bar');

    await setDiskFull(page, true);
    await write(page, 'Written on a full disk.');
    await expect(bar).toContainText("isn't saving your changes");

    await test.step('a picture is refused, and the page says so', async () => {
      await page.getByTestId('toolbar-image').click();
      await page
        .getByTestId('insert-image-file-input')
        .setInputFiles(getDemoAssetPath(DEMO_ASSETS.covers.demo1));
      await page.getByTestId('insert-image-apply').click();
      await expect(page.locator('mat-snack-bar-container')).toContainText(
        "couldn't store the image"
      );
      await expect(chapter(page).locator('img')).toHaveCount(0);
    });

    await test.step('an export has it all the same', async () => {
      await page.getByTestId('sidebar-settings-button').click();
      const archive = await exportProjectArchive(page);
      const documents = await archive.file('documents.json')?.async('string');
      expect(documents).toContain('Written on a full disk.');
      await openChapter(page);
      await expect(chapter(page)).toContainText('Written on a full disk.');
    });

    await setDiskFull(page, false);
    await page.clock.fastForward(LONGEST_WAIT_MS);
    await expect(bar).toHaveCount(0);

    await page.reload();
    await expect(chapter(page)).toContainText('Written on a full disk.');
  });

  test('offers a finished book that it cannot keep', async ({
    localPage: page,
  }) => {
    await installFaults(page);
    await createProjectWithTwoSteps(page, 'No Room', 'no-room');
    await page.goto('/testuser/no-room/publish-plans');
    await page.getByTestId('create-publish-plan-button').click();
    await page.getByTestId('nav-contents').click();
    await page.getByTestId('add-everything-button').click();
    await expect(page.getByTestId('content-item-0')).toBeVisible();
    await page.getByTestId('nav-publish').click();

    await setDiskFull(page, true);
    await page.getByTestId('generate-button').click();
    const title = page.getByTestId('publish-complete-dialog-title');
    await expect(title).toContainText('Download this file now');

    // Neither closes it: the book would be gone
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 5);
    await expect(title).toBeVisible();

    const downloading = page.waitForEvent('download');
    await page.getByTestId('download-button').click();
    expect((await downloading).suggestedFilename()).toContain('.epub');
    await page.getByTestId('close-button').click();
    await expect(title).toHaveCount(0);
    await expect(page.getByTestId('published-item')).toHaveCount(0);
  });

  test('goes on after the system has closed the databases', async ({
    localPage: page,
  }) => {
    await installFaults(page);
    await createProjectWithTwoSteps(page, 'Closed', 'closed');
    await openChapter(page);

    expect(await closeDatabases(page)).toBeGreaterThan(0);
    await write(page, 'Written after a break.');
    await waitForIndexedDBPersisted(
      page,
      await documentDbName(page, 'testuser:closed:readme-novel'),
      ['Written after a break.']
    );
    await expect(page.getByTestId('not-saved-bar')).toHaveCount(0);

    await page.reload();
    await expect(chapter(page)).toContainText('Written after a break.');
  });

  test('says that it cannot read a chapter or a project', async ({
    localPage: page,
  }) => {
    await installFaults(page);
    await createProjectWithTwoSteps(page, 'Unreadable', 'unreadable');
    await openChapter(page);
    await write(page, 'Still there.');
    await waitForIndexedDBPersisted(
      page,
      await documentDbName(page, 'testuser:unreadable:readme-novel'),
      ['Still there.']
    );
    const setUnreadable = (ending: string) =>
      page.evaluate(([key, value]) => sessionStorage.setItem(key, value), [
        UNREADABLE,
        ending,
      ] as const);
    const tryAgain = page.getByTestId('unreadable-try-again');

    await setUnreadable(':readme-novel');
    await page.reload();
    await expect(page.getByTestId('unreadable-document')).toBeVisible();
    await expect(chapter(page)).toHaveCount(0);

    await setUnreadable(':elements');
    await tryAgain.click();
    await expect(page.getByTestId('unreadable-project')).toBeVisible();
    await expect(page.getByTestId('project-tree')).toHaveCount(0);

    await setUnreadable('');
    await tryAgain.click();
    await expect(page.getByTestId('project-tree')).toBeVisible();
    await expect(chapter(page)).toContainText('Still there.');
  });

  test('says that another window deleted the project', async ({
    localPage: page,
  }) => {
    await createProjectWithTwoSteps(page, 'Two Windows', 'two-windows');
    await openChapter(page);

    const other = await page.context().newPage();
    await other.goto('/testuser/two-windows/settings');
    await other.getByTestId('nav-danger').click();
    await other.getByTestId('delete-project-button').click();
    await other.getByTestId('confirm-dialog-input').fill('two-windows');
    await other.getByTestId('confirm-delete-button').click();
    await expect(other.getByTestId('create-new-project-button')).toBeVisible();

    const bar = page.getByTestId('not-saved-bar');
    await expect(bar).toContainText('removed this project');
    await write(page, 'Written after that.');
    await page.getByTestId('not-saved-bookshelf').click();
    await expect(page.getByTestId('create-new-project-button')).toBeVisible();
    await expect(page.getByTestId('project-card')).toHaveCount(0);
    await expect(bar).toHaveCount(0);

    // What was written must not have made its databases anew
    const databases = await page.evaluate(() => indexedDB.databases());
    const names = databases.map(database => database.name);
    expect(names.filter(name => name?.includes('two-windows'))).toEqual([]);
  });

  test('says why it cannot start when the user has blocked storing', async ({
    page,
  }) => {
    // As in Chrome with "Don't allow sites to save data on your device"
    await page.addInitScript(() => {
      Object.defineProperty(globalThis, 'localStorage', {
        get: () => {
          throw new DOMException('Access is denied.', 'SecurityError');
        },
      });
    });
    await page.goto('/');

    const notice = page.getByTestId('storage-blocked');
    await expect(notice).toContainText("can't store anything in this browser");
    await expect(page.locator('router-outlet')).toHaveCount(0);
    await page.getByTestId('storage-blocked-reload').click();
    await expect(notice).toBeVisible();
  });
});
