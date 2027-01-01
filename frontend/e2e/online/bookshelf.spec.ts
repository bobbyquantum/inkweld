import { type Locator, type Page } from '@playwright/test';

import { TEST_PASSWORDS } from '../common/test-credentials';
import { openProjectFromGrid } from '../common/test-helpers';
import {
  ARRIVAL,
  card,
  chapter,
  ON_THE_TRAIN,
  PROLOGUE,
  writeAtEnd,
  writeChapter,
} from '../common/two-devices';
import {
  authenticateUser,
  controlServer,
  createProject,
  expect,
  getApiBaseUrl,
  test as base,
} from './fixtures';

/**
 * The bookshelf of somebody with an account on a server. It brings projects to
 * a device, so that they can be read and written there without the server, and
 * says what is missing when that didn't work.
 */

interface Laptop {
  page: Page;
  server: Awaited<ReturnType<typeof controlServer>>;
}

/** Another device of the person, which has none of their projects yet. */
const test = base.extend<{ laptop: Laptop }>({
  laptop: async ({ authenticatedPage, browser }, use) => {
    const context = await browser.newContext({
      storageState: await authenticatedPage.context().storageState(),
      viewport: { width: 1600, height: 900 },
    });
    const page = await context.newPage();
    await use({ page, server: await controlServer(page) });
    await context.close();
  },
});

/** Starts bringing a project to this device, and puts its cover down again. */
async function download(page: Page, title: string): Promise<void> {
  await openProjectFromGrid(page, card(page, title));
  await page.getByTestId('cover-open-close').click();
}

/** How far the last sync of a project is, or how it ended. */
const sync = (page: Page, title: string): Locator =>
  card(page, title).getByTestId('sync-overlay');

/** Opens a chapter of a project on the bookshelf. */
async function read(page: Page, title: string, name: string): Promise<void> {
  await openProjectFromGrid(page, card(page, title));
  await page.getByTestId(`element-${name}`).click();
}

test.describe('The bookshelf', () => {
  test('has all projects that were downloaded, also without the server', async ({
    authenticatedPage: desk,
    laptop: { page, server },
  }) => {
    await createProject(desk, 'Night Ferry', 'night-ferry');
    await writeChapter(desk, 'Arrival', ARRIVAL);
    await createProject(desk, 'Salt Road', 'salt-road');
    await writeChapter(desk, 'Prologue', PROLOGUE);

    await page.goto('/');
    await download(page, 'Night Ferry');
    await download(page, 'Salt Road');
    // They are fetched one after the other
    await expect(sync(page, 'Salt Road')).toHaveClass(/synced/);

    await server.takeDown();
    await page.reload();
    await read(page, 'Salt Road', 'Prologue');
    await expect(chapter(page)).toContainText(PROLOGUE);
    await page.getByTestId('sidebar-exit-button').click();
    await read(page, 'Night Ferry', 'Arrival');
    await expect(chapter(page)).toContainText(ARRIVAL);
  });

  test('has projects of others too, and they can be written in', async ({
    authenticatedPage: page,
    anonymousPage: author,
  }) => {
    const server = await controlServer(page);
    const name = `author-${Date.now()}`;
    const token = await authenticateUser(author, name, TEST_PASSWORDS.USER);
    await author.addInitScript(
      stored => localStorage.setItem('srv:server-1:auth_token', stored),
      token
    );
    await createProject(author, 'Glass House', 'glass-house');
    await writeChapter(author, 'Arrival', ARRIVAL);
    const invitation = await author.request.post(
      `${getApiBaseUrl()}/api/v1/collaboration/${name}/glass-house/collaborators`,
      {
        headers: { Authorization: `Bearer ${token}` },
        data: { username: page.testCredentials.username, role: 'editor' },
      }
    );
    expect(invitation.ok()).toBe(true);

    await page.goto('/');
    await page.getByTestId('accept-invitation').click();
    await download(page, 'Glass House');
    await expect(sync(page, 'Glass House')).toHaveClass(/synced/);

    await server.takeDown();
    await page.reload();
    await read(page, 'Glass House', 'Arrival');
    await writeAtEnd(page, ON_THE_TRAIN);

    await server.bringUp();
    await page.reload();
    await expect(chapter(author)).toContainText(`${ARRIVAL}${ON_THE_TRAIN}`);
  });

  test('is not hidden by an answer that is not from the server', async ({
    authenticatedPage: desk,
    laptop: { page },
  }) => {
    await createProject(desk, 'Night Ferry', 'night-ferry');
    let isAway = true;
    let asked = 0;
    await page.route(
      url => url.pathname === '/api/v1/projects',
      route => {
        asked++;
        // What Cloudflare says for a server that it doesn't reach
        return isAway
          ? route.fulfill({
              status: 530,
              contentType: 'text/html',
              body: '<h1>Error 1033</h1>',
            })
          : route.continue();
      }
    );

    await test.step('a device that knows no project asks again', async () => {
      await page.goto('/');
      await expect(page.getByTestId('projects-error-state')).toBeVisible();
      isAway = false;
      await page.getByRole('button', { name: 'Retry' }).click();
      await expect(card(page, 'Night Ferry')).toBeVisible();
    });

    await test.step('a device that knows them shows them', async () => {
      isAway = true;
      asked = 0;
      await page.reload();
      // It asks four times before it gives up
      await expect.poll(() => asked).toBe(4);
      await card(page, 'Night Ferry').click();
      await page.getByTestId('cover-open-close').click();
      await expect(page.getByTestId('project-cover-open')).toBeHidden();
      await expect(card(page, 'Night Ferry')).toBeVisible();
      await expect(page.getByTestId('projects-error-state')).toHaveCount(0);
    });
  });

  test('says what a sync could not bring, and fetches it the next time', async ({
    authenticatedPage: desk,
    laptop: { page },
  }) => {
    await createProject(desk, 'Night Ferry', 'night-ferry');
    await writeChapter(desk, 'Arrival', ARRIVAL);
    let isRefusing = true;
    await page.routeWebSocket(/\/api\/v1\/ws\/yjs/, ws => {
      if (isRefusing && !ws.url().includes(':elements')) void ws.close();
      else ws.connectToServer();
    });

    await page.goto('/');
    await download(page, 'Night Ferry');
    // The README too
    await expect(sync(page, 'Night Ferry')).toContainText(
      '2 documents not synced'
    );

    isRefusing = false;
    await page.getByTestId('sync-all-btn').click();
    await expect(sync(page, 'Night Ferry')).toHaveClass(/synced/);
  });

  test('brings a project back whose local data was reset', async ({
    authenticatedPage: desk,
    laptop: { page, server },
  }) => {
    await createProject(desk, 'Night Ferry', 'night-ferry');
    await writeChapter(desk, 'Arrival', ARRIVAL);
    await page.goto('/');
    await download(page, 'Night Ferry');
    await expect(sync(page, 'Night Ferry')).toHaveClass(/synced/);

    await openProjectFromGrid(page, card(page, 'Night Ferry'));
    await page.getByTestId('sidebar-settings-button').click();
    await page.getByTestId('nav-sync').click();
    await page.getByTestId('reset-local-data-button').click();
    const restarted = page.waitForEvent('load');
    await page.getByTestId('confirm-delete-button').click();
    await restarted;
    await page.getByTestId('sidebar-exit-button').click();
    await expect(sync(page, 'Night Ferry')).toHaveClass(/synced/);

    await server.takeDown();
    await page.reload();
    await read(page, 'Night Ferry', 'Arrival');
    await expect(chapter(page)).toContainText(ARRIVAL);
  });
});
