/**
 * Server Unavailable Tests
 *
 * These tests verify local-first behavior when the app is configured
 * for server mode but the server becomes unavailable after initial auth.
 *
 * The fixture authenticates the user first, then blocks all API requests
 * to simulate the server going down after login.
 *
 * Key scenarios tested:
 * 1. Project creation falls back to local storage
 * 2. Pending projects are queued for sync
 * 3. Recovery when server comes back online
 * 4. Cached projects survive a save made while the server is down
 */

import {
  expect,
  getApiBaseUrl,
  type Page,
  type ServerUnavailablePage,
  test,
} from './fixtures';

/**
 * Docker serves the app from the same origin as the API, so let the app's own
 * files through and take down only the API. (Loading them from the service
 * worker instead would undo the outage: `page.route` does not see the requests
 * a service worker makes.) The newest route wins, so call this again after
 * each `serverControl` call that blocks the whole origin.
 */
async function keepAppFilesUp(page: Page): Promise<void> {
  const apiOrigin = new URL(getApiBaseUrl()).origin;
  await page.route(
    url => url.origin === apiOrigin && !url.pathname.startsWith('/api/'),
    route => route.continue()
  );
}

test.beforeEach(async ({ serverUnavailablePage }) => {
  await keepAppFilesUp(serverUnavailablePage);
});

/**
 * Shape of the per-project sync-state record persisted by ProjectSyncService
 * (inkweld-sync database, 'sync-state' store, keyed by `username/slug`).
 */
interface SyncStateRecord {
  status?: string;
  pendingCreation?: { projectData: { slug: string } };
}

/**
 * Read the sync-state record for a project key (`username/slug`) from the
 * `inkweld-sync` database. Returns null when the DB or record does not exist.
 */
async function readSyncState(
  page: Page,
  projectKey: string
): Promise<SyncStateRecord | null> {
  return page.evaluate(async key => {
    try {
      if (typeof indexedDB.databases !== 'function') return null;
      const dbs = await indexedDB.databases();
      const dbName = dbs
        .map(db => db.name)
        .find(n => n?.endsWith('inkweld-sync'));
      if (!dbName) return null;
      const open = indexedDB.open(dbName);
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error ?? new Error('open failed'));
      });
      if (!db.objectStoreNames.contains('sync-state')) {
        db.close();
        return null;
      }
      const store = db
        .transaction('sync-state', 'readonly')
        .objectStore('sync-state');
      const record = await new Promise<unknown>((resolve, reject) => {
        const req = store.get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error ?? new Error('get failed'));
      });
      db.close();
      return (record as SyncStateRecord | null) ?? null;
    } catch {
      return null;
    }
  }, projectKey);
}

/** Whether the project's creation is still queued for the server. */
async function creationState(
  page: ServerUnavailablePage,
  slug: string
): Promise<'missing' | 'queued' | 'synced'> {
  const state = await readSyncState(
    page,
    `${page.testCredentials.username}/${slug}`
  );
  if (!state) return 'missing';
  return state.pendingCreation ? 'queued' : 'synced';
}

/**
 * Wait for locally-fallback project creation to settle. The create-project
 * flow only navigates to the new project page after UnifiedProjectService
 * has BOTH created the local placeholder AND queued the pending-creation
 * record, so the redirect itself is the observable that the local-first
 * fallback completed. The project shell rendering confirms the app finished
 * its initial load over the (degraded) local connection.
 */
async function waitForLocalFallback(page: Page, slug: string): Promise<void> {
  await page.waitForURL(new RegExp(`/${slug}$`));
  await page
    .locator('app-project-tree, [data-testid="connection-strap"]')
    .first()
    .waitFor({ timeout: 15_000 });
}

test.describe('Server Unavailable - Local First Behavior', () => {
  test.describe('Server Recovery', () => {
    test('should create a project locally while the server is down, then sync it', async ({
      serverUnavailablePage,
    }) => {
      // Simulated outages and fallback timing — needs headroom on slow CI runners.
      test.slow();
      const page = serverUnavailablePage as ServerUnavailablePage;

      await page.goto('/create-project');

      // Skip template selection
      const nextButton = page.getByRole('button', { name: /next/i });
      await nextButton.waitFor();
      await nextButton.click();

      // Create project while server is down
      const uniqueSlug = `sync-recovery-${Date.now()}`;
      await page.getByTestId('project-title-input').fill('Sync Recovery Test');
      await page.getByTestId('project-slug-input').fill(uniqueSlug);
      await page.getByTestId('create-project-button').click();

      await waitForLocalFallback(page, uniqueSlug);

      // Nothing has reached the server yet: the creation is queued.
      expect(await creationState(page, uniqueSlug)).toBe('queued');

      // Restore server connectivity and observe the background sync
      // flushing the queued creation: BackgroundSyncService clears the
      // pending-creation record in the inkweld-sync IndexedDB store once
      // the server has accepted it. The retry timing is opaque (tombstone
      // checks, backoff), so poll for the state change rather than the
      // individual HTTP response.
      await page.serverControl.restore();

      // Trigger online event to simulate network recovery
      await page.evaluate(() => {
        window.dispatchEvent(new Event('online'));
      });

      await expect
        .poll(() => creationState(page, uniqueSlug), { timeout: 60_000 })
        .toBe('synced');
    });
  });

  test.describe('Partial Connectivity', () => {
    test('should handle specific API endpoints being down', async ({
      serverUnavailablePage,
    }) => {
      // Simulated outages and fallback timing — needs headroom on slow CI runners.
      test.slow();
      const page = serverUnavailablePage as ServerUnavailablePage;

      // First restore full connectivity
      await page.serverControl.restore();

      // Then block only project creation endpoint
      await page.serverControl.blockEndpoints(['/api/v1/projects']);

      await page.goto('/create-project');

      // Skip template selection
      const nextButton = page.getByRole('button', { name: /next/i });
      await nextButton.waitFor();
      await nextButton.click();

      // Fill in project details
      const uniqueSlug = `partial-outage-${Date.now()}`;
      await page.getByTestId('project-title-input').fill('Partial Outage Test');
      await page.getByTestId('project-slug-input').fill(uniqueSlug);
      await page.getByTestId('create-project-button').click();

      // Wait for the observable fallback (redirect + queued pending state)
      // instead of a fixed delay.
      await waitForLocalFallback(page, uniqueSlug);
      expect(await creationState(page, uniqueSlug)).toBe('queued');
    });

    test('should handle unreliable network with delays', async ({
      serverUnavailablePage,
    }) => {
      // Simulated outages and fallback timing — needs headroom on slow CI runners.
      test.slow();
      const page = serverUnavailablePage as ServerUnavailablePage;

      // Simulate unreliable network (2 second delay then fail)
      await page.serverControl.simulateUnreliable(2000);
      await keepAppFilesUp(page);

      await page.goto('/create-project');

      // Skip template selection - longer timeout for slow network
      const nextButton = page.getByRole('button', { name: /next/i });
      await nextButton.waitFor();
      await nextButton.click();

      // Fill in project details
      const uniqueSlug = `slow-network-${Date.now()}`;
      await page.getByTestId('project-title-input').fill('Slow Network Test');
      await page.getByTestId('project-slug-input').fill(uniqueSlug);

      // Click create - this will be slow: the request must time out before
      // the local fallback can run, so wait on the fallback's observable
      // outcome (redirect + queued pending state) instead of a delay.
      await page.getByTestId('create-project-button').click();
      await waitForLocalFallback(page, uniqueSlug);
      expect(await creationState(page, uniqueSlug)).toBe('queued');
    });
  });
});

test.describe('Server Unavailable - Cached Projects', () => {
  /**
   * The grid renders from a cached copy of the server's project list. Every
   * edit that writes that list back used to build it from the in-memory copy,
   * which is empty until something loads it — so saving from inside a project
   * on a fresh load replaced the cached list with nothing. With the server up
   * the next load refilled it and nobody noticed; with the server down it
   * left the home page on "Failed to load projects" with no way back.
   */
  test('should keep cached projects when a save happens with the server down', async ({
    serverUnavailablePage,
  }) => {
    // Two project creations plus a simulated outage — slow on CI runners.
    test.slow();
    const page = serverUnavailablePage as ServerUnavailablePage;
    const { username } = page.testCredentials;
    const stamp = Date.now();
    const slugs = [`cached-one-${stamp}`, `cached-two-${stamp}`];
    // `project-card` is on both the grid's button and the card inside it, so
    // count the grid's own children to get one hit per project.
    const cards = page.locator(
      '[data-testid="covers-grid"] > [data-testid="project-card"]'
    );

    await test.step('create two projects while the server is up', async () => {
      await page.serverControl.restore();
      for (const [index, slug] of slugs.entries()) {
        await page.goto('/create-project');
        const nextButton = page.getByTestId('next-button');
        await nextButton.waitFor();
        await nextButton.click();
        await page
          .getByTestId('project-title-input')
          .fill(`Cached ${index + 1}`);
        await page.getByTestId('project-slug-input').fill(slug);
        await page.getByTestId('create-project-button').click();
        await page.waitForURL(new RegExp(slug));
      }

      await page.goto('/');
      await expect(cards).toHaveCount(slugs.length);
    });

    await test.step('the server goes down and the user renames one project', async () => {
      await page.serverControl.block();
      await keepAppFilesUp(page);

      // Straight into the project: a fresh load, so nothing has populated the
      // in-memory project list — the state that used to wipe the cache.
      await page.goto(`/${username}/${slugs[0]}`);
      await page.getByTestId('project-cover-edit').click();

      const editDialog = page.getByTestId('edit-project-dialog');
      await expect(editDialog).toBeVisible();
      await editDialog
        .getByTestId('edit-project-title-input')
        .fill('Renamed Offline');
      await editDialog.getByTestId('edit-project-save').click();
      await expect(editDialog).not.toBeVisible();
    });

    await test.step('both projects are still on the home page', async () => {
      await page.goto('/');
      await expect(cards).toHaveCount(slugs.length);
      await expect(page.getByTestId('projects-error-state')).toBeHidden();
      // The rename went into the cached list too, not just the project page.
      // The grid is sorted, so pick the card out by its text rather than
      // assuming a position.
      await expect(cards.filter({ hasText: 'Renamed Offline' })).toHaveCount(1);
    });
  });
});
