import type { Locator, Page } from '@playwright/test';

import { TEST_PASSWORDS } from '../common/test-credentials';
import {
  documentDbName,
  openProjectFromGrid,
  waitForIndexedDBStable,
} from '../common/test-helpers';
import {
  createOfflineProject,
  expect,
  getAppMode,
  getOfflineProjects,
  test,
} from './fixtures';
const API_BASE = process.env['API_BASE_URL'] ?? 'http://localhost:9333';

/**
 * Helper function to open the profile manager dialog from user menu
 */
async function openProfileManager(page: Page) {
  // Click user menu button
  await page.locator('[data-testid="user-menu-button"]').click();
  // Click server switcher to open submenu
  await page.locator('[data-testid="switch-server-button"]').click();
  // Click manage profiles
  await page.locator('[data-testid="manage-profiles-button"]').click();
  // Wait for the dialog to open
  await expect(page.getByTestId('profile-manager-title')).toBeVisible();
}

/**
 * Wait for a project's button in the home page grid. The migration is
 * asynchronous and the list can take a few seconds (and sometimes a reload)
 * to surface a new server project, so reload up to ~30s before giving up.
 */
async function waitForProjectInGrid(
  page: Page,
  title: string
): Promise<Locator> {
  const button = page.getByRole('button', {
    name: new RegExp(`Open project ${title}`, 'i'),
  });
  await expect(async () => {
    try {
      await expect(button).toBeVisible({ timeout: 5000 });
    } catch (error) {
      await page.reload();
      throw error;
    }
  }).toPass({ timeout: 30_000 });
  return button;
}

/** Click a control that makes the app reload itself, and wait for the load. */
async function clickAndWaitForReload(
  page: Page,
  control: Locator
): Promise<void> {
  const reloaded = page.waitForEvent('load');
  await control.click();
  await reloaded;
}

/**
 * Full-stack e2e test for offline→server migration
 *
 * This test verifies the complete migration workflow:
 * 1. Create projects in offline mode, one with document text
 * 2. Open profile manager dialog
 * 3. Add server and trigger migration
 * 4. Authenticate
 * 5. Trigger Sync All to upload projects to server
 * 6. Verify projects and document text exist on server
 */
test.describe('Offline to Server Migration', () => {
  // Run migration tests serially to avoid parallel execution interference
  test.describe.configure({ mode: 'serial' });

  test('should migrate local projects and their document text to server after registration', async ({
    offlinePage,
  }) => {
    // Increase timeout for this slow test
    test.setTimeout(90000);

    // Step 1: Verify we're in offline mode (page already navigated by fixture)
    const initialMode = await getAppMode(offlinePage);
    expect(initialMode).toBe('local');

    // Step 2: Create two offline projects using the helper
    await createOfflineProject(
      offlinePage,
      'Offline Story',
      'offline-story',
      'A short story created offline'
    );
    await createOfflineProject(
      offlinePage,
      'Offline Novel',
      'offline-novel',
      'A novel created in offline mode'
    );

    // Step 2a: Write in the novel's README, and wait until it is stored
    const testContent = 'Test content created in offline mode.';
    await offlinePage.getByTestId('element-README').click();
    await expect(offlinePage).toHaveURL(/\/document\/[^/]+$/);
    const editor = offlinePage.locator('.ProseMirror');
    await expect(editor).toBeVisible();
    await editor.click();
    await offlinePage.keyboard.press('Control+End');
    await offlinePage.keyboard.type(testContent);
    await expect(editor).toContainText(testContent);
    const [username, slug, , elementId] = new URL(offlinePage.url()).pathname
      .split('/')
      .filter(Boolean);
    await waitForIndexedDBStable(
      offlinePage,
      await documentDbName(offlinePage, `${username}:${slug}:${elementId}`)
    );

    // Step 3: Verify offline projects were created
    const offlineProjects = await getOfflineProjects(offlinePage);
    expect(offlineProjects).toHaveLength(2);
    expect(offlineProjects.map((p: { slug: string }) => p.slug)).toContain(
      'offline-novel'
    );
    expect(offlineProjects.map((p: { slug: string }) => p.slug)).toContain(
      'offline-story'
    );

    // Step 4: Open profile manager dialog from user menu
    await openProfileManager(offlinePage);

    // Step 5: Click "Add Server" button
    await offlinePage.locator('[data-testid="add-server-button"]').click();

    // Wait for add server form to load
    await expect(
      offlinePage.locator('[data-testid="new-server-url-input"]')
    ).toBeVisible();

    // Step 6: Enter server URL
    await offlinePage
      .locator('[data-testid="new-server-url-input"]')
      .fill(API_BASE);

    // Step 7: Click "Connect" button - this will trigger migration flow since we have local projects
    await offlinePage.locator('[data-testid="connect-server-button"]').click();

    // Step 8: Should see migration view with authentication form (first step)
    await expect(
      offlinePage.getByRole('heading', { name: 'Create a Server Account' })
    ).toBeVisible();

    // Step 9: Register a new user
    const testUsername = `migrationtest-${Date.now()}`;
    const testPassword = TEST_PASSWORDS.USER;

    await offlinePage
      .locator('[data-testid="migration-username-input"]')
      .fill(testUsername);
    await offlinePage
      .locator('[data-testid="migration-password-input"]')
      .fill(testPassword);
    await offlinePage
      .locator('[data-testid="migration-confirm-password-input"]')
      .fill(testPassword);

    // Step 9a: Click authenticate to complete step 1
    await offlinePage
      .locator('[data-testid="migrate-authenticate-button"]')
      .click();

    // Step 9b: Should now see project selection (step 2)
    await expect(
      offlinePage.getByRole('heading', {
        name: /Select Projects to Migrate/i,
      })
    ).toBeVisible();

    // Step 9c: Both local projects must be listed and selected by default.
    // Asserting the rows (not just the select-all header) guards against the
    // regression where the selection step rendered before defaults were
    // initialised and the migrate button silently skipped migration.
    await expect(
      offlinePage.locator('[data-testid="select-all-projects"]')
    ).toBeVisible();
    await expect(
      offlinePage.locator('[data-testid="select-project-offline-novel"]')
    ).toBeVisible();
    await expect(
      offlinePage.locator('[data-testid="select-project-offline-story"]')
    ).toBeVisible();
    await expect(
      offlinePage.locator('[data-testid="migrate-projects-button"]')
    ).toContainText(/Migrate/i);

    // Step 9d: Click migrate button to complete step 2
    const reloaded = offlinePage.waitForEvent('load');
    await offlinePage
      .locator('[data-testid="migrate-projects-button"]')
      .click();

    // Step 10: Wait for migration and sync to complete
    // The dialog shows sync-success when migration and server sync are done
    const syncSuccess = offlinePage.locator('[data-testid="sync-success"]');

    // Wait for the success message - this indicates migration and sync are fully complete
    await expect(syncSuccess).toBeVisible();

    // Step 11: The dialog then reloads the app on the home page
    await reloaded;

    // Wait for the user menu button to appear (indicates successful authentication)
    await expect(
      offlinePage.locator('[data-testid="user-menu-button"]')
    ).toBeVisible();

    // Step 12: Both projects are in the project grid
    await waitForProjectInGrid(offlinePage, 'Offline Story');
    const novel = await waitForProjectInGrid(offlinePage, 'Offline Novel');

    // Step 13: The document text came along
    await openProjectFromGrid(offlinePage, novel);
    await expect(offlinePage).toHaveURL(/.*offline-novel.*/);
    await offlinePage.getByTestId('element-README').click();
    await expect(
      offlinePage
        .getByTestId('document-sync-status')
        .getByTestId('document-sync-dot')
    ).toHaveClass(/synced/);
    await expect(offlinePage.locator('.ProseMirror')).toContainText(
      testContent
    );
  });

  /**
   * Test that validates the slug conflict rename feature:
   * 1. Start in local mode, create a project
   * 2. Migrate to server (so it exists on server)
   * 3. Switch back to local mode
   * 4. Create a second project on server (for rename conflict testing)
   * 5. Create a new local project with unique slug
   * 6. Delete the server profile, then re-add and login
   * 7. The local project should NOT conflict (different slug)
   * 8. But if we tried to rename to a server slug, it should show error
   *
   * Actually, simpler approach:
   * 1. Create local project A
   * 2. Migrate to server (creates A on server)
   * 3. Create project B on server
   * 4. Switch to local, clear local projects, create local project A again
   * 5. Re-add server (same profile exists), trigger migration
   * 6. A conflicts, try to rename to B's slug → should fail
   * 7. Rename to unique slug → should work
   */
  test('should validate renamed slugs against existing server projects', async ({
    offlinePage,
  }) => {
    // Increase timeout for this complex multi-step test
    test.setTimeout(120000);

    const testId = Date.now();
    const projectASlug = `project-a-${testId}`;
    const projectBSlug = `project-b-${testId}`;
    const uniqueSlug = `unique-${testId}`;
    const testPassword = TEST_PASSWORDS.USER;
    const testUsername = `conflictuser-${testId}`;

    // ════════════════════════════════════════════════════════════════════════
    // PHASE 1: Create local project A and migrate to server
    // ════════════════════════════════════════════════════════════════════════

    // Step 1: Verify we're in offline mode
    const initialMode = await getAppMode(offlinePage);
    expect(initialMode).toBe('local');

    // Step 2: Create local project A
    await createOfflineProject(
      offlinePage,
      'Project A',
      projectASlug,
      'First project for conflict testing'
    );

    // Step 3: Open profile manager and add server
    await offlinePage.goto('/');
    await openProfileManager(offlinePage);

    await offlinePage.locator('[data-testid="add-server-button"]').click();
    await expect(
      offlinePage.locator('[data-testid="new-server-url-input"]')
    ).toBeVisible();

    await offlinePage
      .locator('[data-testid="new-server-url-input"]')
      .fill(API_BASE);
    await offlinePage.locator('[data-testid="connect-server-button"]').click();

    // Step 4: Register new user
    await expect(
      offlinePage.getByRole('heading', { name: 'Create a Server Account' })
    ).toBeVisible();

    await offlinePage
      .locator('[data-testid="migration-username-input"]')
      .fill(testUsername);
    await offlinePage
      .locator('[data-testid="migration-password-input"]')
      .fill(testPassword);
    await offlinePage
      .locator('[data-testid="migration-confirm-password-input"]')
      .fill(testPassword);

    await offlinePage
      .locator('[data-testid="migrate-authenticate-button"]')
      .click();

    // Step 5: Migrate the project
    await expect(
      offlinePage.getByRole('heading', { name: /Select Projects to Migrate/i })
    ).toBeVisible();

    // Migrating ends with the dialog reloading the app on the home page
    const firstMigrationReload = offlinePage.waitForEvent('load');
    await offlinePage
      .locator('[data-testid="migrate-projects-button"]')
      .click();
    await expect(
      offlinePage.locator('[data-testid="sync-success"]')
    ).toBeVisible();
    await firstMigrationReload;

    // Verify project A exists on server
    await waitForProjectInGrid(offlinePage, 'Project A');

    // ════════════════════════════════════════════════════════════════════════
    // PHASE 2: Create project B on server (to test rename conflict)
    // ════════════════════════════════════════════════════════════════════════

    await offlinePage.goto('/create-project');
    await offlinePage.waitForLoadState('domcontentloaded');

    await offlinePage.getByRole('button', { name: /next/i }).click();
    await expect(
      offlinePage.locator('[data-testid="project-title-input"]')
    ).toBeVisible();

    await offlinePage
      .locator('[data-testid="project-title-input"]')
      .fill('Project B');
    await offlinePage
      .locator('[data-testid="project-slug-input"]')
      .fill(projectBSlug);
    await offlinePage.locator('[data-testid="create-project-button"]').click();

    await expect(offlinePage).toHaveURL(new RegExp(`.*${projectBSlug}.*`));

    // ════════════════════════════════════════════════════════════════════════
    // PHASE 3: Switch to local mode and create a conflicting project
    // ════════════════════════════════════════════════════════════════════════

    await offlinePage.goto('/');
    await openProfileManager(offlinePage);

    // Click on the local profile item to switch to local mode
    const localProfileButton = offlinePage
      .locator('[data-testid^="profile-item-"][data-kind="local"]')
      .first();
    await clickAndWaitForReload(offlinePage, localProfileButton);

    // Verify we're in local mode
    const localMode = await getAppMode(offlinePage);
    expect(localMode).toBe('local');

    // Clear existing local projects AND server profiles to force fresh migration
    await offlinePage.evaluate(() => {
      // Clear existing local projects
      localStorage.removeItem('local:inkweld-local-projects');
      localStorage.removeItem('local:inkweld-migrated-projects');
      // Clear server profiles to force re-adding server
      localStorage.removeItem('inkweld-profiles');
    });

    // Reload to pick up the localStorage change
    await offlinePage.reload();

    // After clearing profiles, we should still be in local mode
    // (the fixture starts in local mode)
    const afterClearMode = await getAppMode(offlinePage);
    expect(afterClearMode).toBe('local');

    // Create a new local project with the same slug as Project A on server
    await createOfflineProject(
      offlinePage,
      'Local Project A Copy',
      projectASlug,
      'This will conflict with Project A on server'
    );

    // Verify the local project was created
    const localProjects = await getOfflineProjects(offlinePage);
    expect(localProjects.length).toBeGreaterThanOrEqual(1);
    const createdProject = localProjects.find(
      (p: { slug: string }) => p.slug === projectASlug
    );
    expect(createdProject).toBeTruthy();

    // ════════════════════════════════════════════════════════════════════════
    // PHASE 4: Add server fresh and login to trigger migration
    // ════════════════════════════════════════════════════════════════════════

    await offlinePage.goto('/');
    await openProfileManager(offlinePage);

    // Add server (profiles were cleared so we must add fresh)
    await offlinePage.locator('[data-testid="add-server-button"]').click();
    await expect(
      offlinePage.locator('[data-testid="new-server-url-input"]')
    ).toBeVisible();

    await offlinePage
      .locator('[data-testid="new-server-url-input"]')
      .fill(API_BASE);
    await offlinePage.locator('[data-testid="connect-server-button"]').click();

    // Switch to login mode - click the "Have an account? Log in" button
    const loginToggle = offlinePage.locator(
      '[data-testid="toggle-auth-mode-button"]'
    );
    await expect(loginToggle).toBeVisible();
    await loginToggle.click();

    // The login form has no confirm-password field
    await expect(
      offlinePage.locator('[data-testid="migration-confirm-password-input"]')
    ).toBeHidden();

    // Login with existing user
    await offlinePage
      .locator('[data-testid="migration-username-input"]')
      .fill(testUsername);
    await offlinePage
      .locator('[data-testid="migration-password-input"]')
      .fill(testPassword);

    await offlinePage
      .locator('[data-testid="migrate-authenticate-button"]')
      .click();

    // Migration heading MUST be visible - this test requires migration flow
    const migrationHeading = offlinePage.getByRole('heading', {
      name: /Select Projects to Migrate/i,
    });
    await expect(migrationHeading).toBeVisible();

    // Verify the local project is shown in the migration list
    const projectCheckbox = offlinePage.getByRole('checkbox', {
      name: /Local Project A Copy/i,
    });
    await expect(projectCheckbox).toBeVisible();

    // The project should show conflict warning icon
    const conflictIcon = offlinePage.getByTestId('conflict-icon').first();
    await expect(conflictIcon).toBeVisible();

    // The rename input should be visible for the conflicting project
    const renameInput = offlinePage.locator(
      `[data-testid="rename-slug-${projectASlug}"]`
    );
    await expect(renameInput).toBeVisible();

    // ════════════════════════════════════════════════════════════════════════
    // PHASE 5: Test that renaming to existing server slug shows error
    // ════════════════════════════════════════════════════════════════════════

    // Clear and type Project B's slug (which exists on server)
    await renameInput.clear();
    await renameInput.fill(projectBSlug);

    // The field says that the new slug is taken too
    await expect(
      offlinePage.getByTestId(`slug-problem-${projectASlug}`)
    ).toContainText('already taken');

    // The Migrate button should be disabled due to unresolved conflict
    const migrateButton = offlinePage.locator(
      '[data-testid="migrate-projects-button"]'
    );
    await expect(migrateButton).toBeDisabled();

    // ════════════════════════════════════════════════════════════════════════
    // PHASE 6: Rename to a valid unique slug and migrate
    // ════════════════════════════════════════════════════════════════════════

    // Now rename to a unique slug - use pressSequentially to ensure input events fire
    await renameInput.click();
    await renameInput.fill('');
    await renameInput.pressSequentially(uniqueSlug, { delay: 50 });

    // Wait for validation - should show check icon
    const validIcon = offlinePage.getByTestId('valid-icon').first();
    await expect(validIcon).toBeVisible();

    // Migrate button should now be enabled
    await expect(migrateButton).toBeEnabled();

    // Click migrate - the dialog will show progress then sync
    const secondMigrationReload = offlinePage.waitForEvent('load');
    await migrateButton.click();

    // Wait for sync to complete - the sync success element should appear
    const renamedSyncSuccess = offlinePage.locator(
      '[data-testid="sync-success"]'
    );
    await expect(renamedSyncSuccess).toBeVisible();

    // The dialog reloads the app on the home page after sync success
    await secondMigrationReload;

    // ════════════════════════════════════════════════════════════════════════
    // PHASE 7: Verify the project exists ON THE SERVER with the renamed slug
    // ════════════════════════════════════════════════════════════════════════

    // First verify the renamed project is visible on home page
    await expect(offlinePage.locator('body')).toContainText(
      'Local Project A Copy'
    );

    // Navigate to the project to confirm it has the renamed slug
    const projectCard = offlinePage.getByRole('button', {
      name: /Open project Local Project A Copy/i,
    });
    await expect(projectCard).toBeVisible();
    await openProjectFromGrid(offlinePage, projectCard);

    // URL should contain the renamed slug
    await expect(offlinePage).toHaveURL(new RegExp(`.*${uniqueSlug}.*`));

    // ════════════════════════════════════════════════════════════════════════
    // PHASE 8: Verify project persists after switching profiles
    // This confirms it's actually on the server, not just local
    // ════════════════════════════════════════════════════════════════════════

    // Go home and switch to local mode
    await offlinePage.goto('/');
    await openProfileManager(offlinePage);

    // Switch to local mode
    const localProfileSwitch = offlinePage
      .locator('[data-testid^="profile-item-"][data-kind="local"]')
      .first();
    await clickAndWaitForReload(offlinePage, localProfileSwitch);

    // In local mode, we should NOT see the migrated project (it's on server now)
    const localModeCheck = await getAppMode(offlinePage);
    expect(localModeCheck).toBe('local');

    // The migrated project should NOT be in local mode anymore
    await expect(
      offlinePage.locator('body').getByText('Local Project A Copy')
    ).not.toBeVisible();

    // Now switch back to server mode
    await openProfileManager(offlinePage);
    const serverProfileSwitch = offlinePage
      .locator('[data-testid^="profile-item-"][data-kind="server"]')
      .filter({ hasText: /localhost/i })
      .first();
    await clickAndWaitForReload(offlinePage, serverProfileSwitch);

    // The migrated project should be visible on the server
    await expect(offlinePage.locator('body')).toContainText(
      'Local Project A Copy'
    );

    // We should also see both original projects (A and B) plus the migrated one
    await expect(offlinePage.locator('body')).toContainText('Project A');
    await expect(offlinePage.locator('body')).toContainText('Project B');

    // Finally, verify we can navigate to the migrated project with the renamed slug
    const migratedProjectCard = offlinePage.getByRole('button', {
      name: /Open project Local Project A Copy/i,
    });
    await openProjectFromGrid(offlinePage, migratedProjectCard);
    await expect(offlinePage).toHaveURL(new RegExp(`.*${uniqueSlug}.*`));
  });
});
