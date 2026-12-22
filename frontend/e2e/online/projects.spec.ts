/**
 * Project Workflow Tests - Online Mode
 *
 * Tests that verify project creation, management, and navigation
 * work correctly in server mode with the real backend.
 *
 * NOTE: Form-validation, URL-preview, slug autogen, and cancel are merged
 * into a single test with `test.step()` since they all share the same
 * authenticated /create-project page. Creating a project is a second test, and
 * the anonymous redirect checks share one test with two steps.
 */
import { expect, test } from './fixtures';

async function gotoCreateProjectStep2(page: import('@playwright/test').Page) {
  await page.goto('/create-project');
  const nextButton = page.getByRole('button', { name: /next/i });
  await expect(nextButton).toBeVisible();
  await nextButton.click();
  // Step 2 is ready when the title input is visible.
  await expect(page.getByTestId('project-title-input')).toBeVisible();
}

test.describe('Online Project Workflows', () => {
  test('create-project form: validation, slug autogen, URL preview, cancel', async ({
    authenticatedPage: page,
  }) => {
    await gotoCreateProjectStep2(page);

    const titleInput = page.getByTestId('project-title-input');
    const slugInput = page.getByTestId('project-slug-input');
    const createBtn = page.getByTestId('create-project-button');
    const preview = page.getByTestId('project-url-preview');

    await test.step('needs both title and slug, and previews the URL', async () => {
      await expect(createBtn).toBeDisabled();
      await slugInput.fill('preview-test');
      await expect(preview).toContainText('preview-test');
      await expect(createBtn).toBeDisabled();
    });

    await test.step('generates the slug from the title', async () => {
      await titleInput.fill('My Awesome Project');
      await expect(slugInput).toHaveValue('my-awesome-project');
      await expect(preview).toContainText('my-awesome-project');
      await expect(createBtn).toBeEnabled();
    });

    await test.step('cancels project creation and returns home', async () => {
      await page.getByLabel('Back').click();
      await expect(page).toHaveURL('/');
    });
  });

  test('creates a project with long content that is reachable by direct URL', async ({
    authenticatedPage: page,
  }) => {
    await gotoCreateProjectStep2(page);
    const longTitle = 'A'.repeat(100);
    const slug = `persist-test-${Date.now()}`;
    await page.getByTestId('project-title-input').fill(longTitle);
    await page.getByTestId('project-slug-input').fill(slug);
    await page.getByTestId('project-description-input').fill('B'.repeat(500));
    await page.getByTestId('create-project-button').click();
    await page.waitForURL(new RegExp(slug));

    // Navigate away and back via direct URL.
    const projectUrl = page.url();
    await page.goto('/');
    await expect(
      page.getByTestId('project-card').filter({ hasText: longTitle }).first()
    ).toBeVisible();
    await page.goto(projectUrl);
    await expect(page.getByTestId('project-tree')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(slug));
  });

  test('anonymous users are redirected away from authenticated routes', async ({
    anonymousPage: page,
  }) => {
    await test.step('redirects anonymous user away from /create-project', async () => {
      await page.goto('/create-project');
      await expect(page).toHaveURL('/');
    });

    await test.step('redirects anonymous user away from a project URL', async () => {
      await page.goto('/testuser/test-project');
      await expect(page).toHaveURL('/');
    });
  });
});
