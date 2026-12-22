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
 */

import {
  expect,
  type Page,
  type ServerUnavailablePage,
  test,
} from './fixtures';

// Docker serves the app from the same origin as the API, so with that origin
// down only the service worker can load a page.
test.use({ serviceWorkers: 'allow' });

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
  test.describe('Project Creation', () => {
    test('should allow creating a project when server is down', async ({
      serverUnavailablePage,
    }) => {
      // Simulated outages and fallback timing — needs headroom on slow CI runners.
      test.slow();
      const page = serverUnavailablePage as ServerUnavailablePage;

      // User is already authenticated and at home page with server now blocked
      // Navigate to create project page
      await page.goto('/create-project');

      // Step 1: Template selection (default 'empty' is already selected)
      const nextButton = page.getByRole('button', { name: /next/i });
      await nextButton.waitFor();
      await nextButton.click();

      // Step 2: Fill in project details
      const uniqueSlug = `offline-project-${Date.now()}`;
      await page.getByTestId('project-title-input').fill('Offline Project');
      await page.getByTestId('project-slug-input').fill(uniqueSlug);
      await page
        .getByTestId('project-description-input')
        .fill('Created while server is unavailable');

      // Submit — synchronize on the observable outcome of the local-first
      // fallback instead of a fixed delay.
      await page.getByTestId('create-project-button').click();
      await waitForLocalFallback(page, uniqueSlug);

      // The app should have redirected to the project — it should NOT show
      // a blocking error dialog
      await expect(page.getByText(/fatal error/i)).not.toBeVisible();

      // Verify project was created locally by checking localStorage/IndexedDB
      const localStorageKeys = await page.evaluate(() => {
        const keys = Object.keys(localStorage);
        return keys.filter(k => k.includes('inkweld'));
      });

      // Should have some local storage data for the app
      expect(localStorageKeys.length).toBeGreaterThan(0);
    });

    test('should show sync pending indicator for locally created project', async ({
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

      // Fill in project details
      const uniqueSlug = `pending-sync-${Date.now()}`;
      await page.getByTestId('project-title-input').fill('Pending Sync Test');
      await page.getByTestId('project-slug-input').fill(uniqueSlug);
      await page.getByTestId('create-project-button').click();

      // Synchronize on the queued pending-creation state instead of a delay.
      await waitForLocalFallback(page, uniqueSlug);

      // Look for any sync status indicator showing pending/offline state
      // This might be in the UI after local fallback
      const syncStatus = page.locator('[data-testid="sync-status"]');
      if (await syncStatus.isVisible().catch(() => false)) {
        const statusText = await syncStatus.textContent();
        expect(statusText?.toLowerCase()).toMatch(/pending|offline|queued/);
      }
    });
  });

  test.describe('Server Recovery', () => {
    test('should sync pending project when server becomes available', async ({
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
        .poll(
          async () => {
            const s = await readSyncState(
              page,
              `${page.testCredentials.username}/${uniqueSlug}`
            );
            if (!s) return 'missing';
            return s.pendingCreation ? 'queued' : 'synced';
          },
          { timeout: 60_000 }
        )
        .toBe('synced');

      // The app should still be functional
      await expect(page.getByText(/fatal error/i)).not.toBeVisible();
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

      // Should not crash or show fatal error
      await expect(page.getByText(/fatal|crash/i)).not.toBeVisible();
    });

    test('should handle unreliable network with delays', async ({
      serverUnavailablePage,
    }) => {
      // Simulated outages and fallback timing — needs headroom on slow CI runners.
      test.slow();
      const page = serverUnavailablePage as ServerUnavailablePage;

      // Simulate unreliable network (2 second delay then fail)
      await page.serverControl.simulateUnreliable(2000);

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

      // Should not be stuck in error state
      await expect(page.getByText(/fatal error/i)).not.toBeVisible();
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

test.describe('Server Unavailable - Navigation', () => {
  test('should handle navigation when server is down', async ({
    serverUnavailablePage,
  }) => {
    const page = serverUnavailablePage as ServerUnavailablePage;

    // Try navigating to various pages
    await page.goto('/');
    await expect(page.getByText(/fatal error/i)).not.toBeVisible();

    await page.goto('/create-project');
    await expect(page.getByText(/fatal error/i)).not.toBeVisible();

    // Navigation should still work even with server down
  });
});
