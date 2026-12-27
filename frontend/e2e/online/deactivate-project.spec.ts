import {
  createProjectWithTwoSteps,
  documentDbName,
  generateUniqueSlug,
  waitForIndexedDBPersisted,
} from '../common/test-helpers';
import { expect, getApiBaseUrl, test } from './fixtures';

/**
 * Deactivating a project deletes its copy on this device. A chapter written
 * while the server was away, and not opened since, used to go with it.
 */
test.describe('Deactivate on this device', () => {
  test('should name unsent writing, and send it as soon as it can', async ({
    authenticatedPage: page,
  }) => {
    // Away like in reconnect-after-offline-start.spec.ts: only the API, since
    // Docker serves the app itself from the same origin.
    let isServerAway = false;
    await page.route(`${getApiBaseUrl()}/api/**`, route =>
      isServerAway ? route.abort('connectionfailed') : route.fallback()
    );
    await page.routeWebSocket(/\/api\/v1\/ws\/yjs/, ws => {
      if (isServerAway) void ws.close();
      else ws.connectToServer();
    });

    const title = 'Unsent Writing';
    const slug = generateUniqueSlug('unsent-writing');
    const card = page
      .getByTestId('project-card')
      .filter({ hasText: title })
      .first();
    const prose = page.getByTestId('document-editor').locator('.ProseMirror');
    const confirmButton = page.getByTestId('confirm-delete-button');
    const askToDeactivate = async () => {
      await card.getByTestId('project-card-kebab').click();
      await page.getByTestId('project-card-deactivate').click();
    };

    await test.step('write while the server is away', async () => {
      await createProjectWithTwoSteps(
        page,
        title,
        slug,
        undefined,
        'worldbuilding-empty'
      );
      await expect(page.getByTestId('element-README')).toBeVisible();
      isServerAway = true;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByTestId('element-README').click();
      await prose.click();
      await page.keyboard.insertText('Written offline.');
      const readmeDb = await documentDbName(
        page,
        `${page.testCredentials.username}:${slug}:readme-001`
      );
      await waitForIndexedDBPersisted(page, readmeDb, ['Written offline.']);
    });

    await test.step('the question names it and wants a typed answer', async () => {
      await page.goto('/');
      await askToDeactivate();

      await expect(
        page.getByTestId('confirmation-dialog-details')
      ).toContainText('README');
      await expect(page.getByTestId('confirm-dialog-input')).toBeVisible();
      await expect(confirmButton).toBeDisabled();
      await page.getByTestId('cancel-dialog-button').click();
    });

    await test.step('once the server is back, it is sent first', async () => {
      isServerAway = false;
      await askToDeactivate();

      await expect(confirmButton).toBeEnabled();
      await expect(page.getByTestId('confirmation-dialog-details')).toHaveCount(
        0
      );
      await confirmButton.click();
      await expect(card.getByTestId('download-hint')).toBeVisible();
    });

    await test.step('and is there after downloading the project again', async () => {
      const begin = page.getByTestId('cover-open-begin');
      await card.click();
      await begin.click();
      await expect(begin).toContainText('Begin', { timeout: 15_000 });
      await begin.click();
      await page.getByTestId('element-README').click();
      await expect(prose).toContainText('Written offline.');
    });
  });
});
