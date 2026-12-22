/**
 * In-app Navigation Tests - Online Mode
 *
 * Verifies that the browser's back and forward buttons work with the app's
 * own (client-side) navigation.
 */
import { expect, test } from './fixtures';

test.describe('Online Application Launch', () => {
  test('should handle browser back/forward navigation', async ({
    authenticatedPage: page,
  }) => {
    const homeCreateButton = page.getByTestId('create-first-project-button');
    await homeCreateButton.click();
    await expect(page).toHaveURL('/create-project');
    await expect(page.getByTestId('next-button')).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL('/');
    await expect(homeCreateButton).toBeVisible();

    await page.goForward();
    await expect(page).toHaveURL('/create-project');
    await expect(page.getByTestId('next-button')).toBeVisible();
  });
});
