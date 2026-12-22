/**
 * Account Settings Tests - Online Mode
 *
 * `oauth-mcp.spec.ts` covers connecting and revoking apps.
 */
import { expect, test } from './fixtures';

test.describe('Account Settings Page', () => {
  test('should show that a new user has no connected apps', async ({
    authenticatedPage: page,
  }) => {
    await page.goto('/settings');
    await expect(page.getByTestId('authorized-apps-empty')).toBeVisible();
  });

  test('should send an anonymous visitor home', async ({
    anonymousPage: page,
  }) => {
    await page.goto('/settings');
    await expect(page).toHaveURL('/');
  });
});
