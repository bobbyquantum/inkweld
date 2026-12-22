/**
 * About Page Tests - Online Mode
 *
 * The About page and changelog are public. `local/about.spec.ts` covers what
 * the About page shows.
 */
import { expect, test } from './fixtures';

test.describe('About Page - Online', () => {
  test('should let an anonymous visitor read about the app and its changelog', async ({
    anonymousPage: page,
  }) => {
    await page.goto('/about');
    await expect(page.getByTestId('version-card')).toBeVisible();

    await page.getByRole('button', { name: /view changelog/i }).click();
    await expect(page).toHaveURL(/\/about\/changelog/);
    await expect(page.locator('h1')).toContainText('Changelog');
    await expect(page.locator('mat-expansion-panel').first()).toBeVisible();

    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/about$/);
  });
});
