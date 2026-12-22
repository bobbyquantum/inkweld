/**
 * Forgot Password E2E Tests - Online Mode
 *
 * Tests the forgot password request form accessible to anonymous users:
 * the submit button's state, the success confirmation, and the way back home.
 */
import { expect, test } from './fixtures';

test.describe('Forgot Password', () => {
  test('requests a reset link and returns home', async ({
    anonymousPage: page,
  }) => {
    await page.goto('/forgot-password');
    const submit = page.getByTestId('forgot-submit-button');

    await test.step('submit needs an email', async () => {
      await expect(submit).toBeDisabled();
      await page.getByTestId('forgot-email-input').fill('user@example.com');
      await expect(submit).toBeEnabled();
    });

    await test.step('submitting shows the success state', async () => {
      // The backend answers the same way whether or not the account exists
      await submit.click();
      await expect(page.getByTestId('forgot-success')).toBeVisible();
    });

    await test.step('the back link returns home', async () => {
      await page.getByTestId('back-to-login').click();
      await expect(page).toHaveURL('/');
    });
  });
});
