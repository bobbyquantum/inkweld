import { TEST_PASSWORDS } from '../../common/test-credentials';
import { expect, test } from '../fixtures';

const API_BASE = process.env['API_BASE_URL'] ?? 'http://localhost:9333';

// Helper to open register dialog
async function openRegisterDialog(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.getByTestId('welcome-register-button').click();
  // Wait for register dialog to appear
  await expect(page.getByTestId('register-dialog')).toBeVisible();
  // Wait for OAuth providers to load (spinner disappears)
  await expect(page.locator('mat-progress-spinner')).toBeHidden();
}

test.describe('User Registration', () => {
  test('gates the button on a valid form, then registers and signs in the new user', async ({
    anonymousPage: page,
  }) => {
    await openRegisterDialog(page);

    const username = page.getByTestId('username-input');
    const password = page.getByTestId('password-input');
    const confirmPassword = page.getByTestId('confirm-password-input');
    const registerButton = page.locator(
      'mat-dialog-container [data-testid="register-button"]'
    );
    const uniqueUsername = `newuser${Date.now()}`;

    await test.step('empty form', async () => {
      await expect(registerButton).toBeDisabled();
    });

    await test.step('username below the minimum length', async () => {
      await username.fill('ab');
      await page.keyboard.press('Tab'); // Blur to trigger validation
      await expect(page.getByTestId('username-error')).toContainText(
        'Username must be at least 3 characters'
      );
      await expect(registerButton).toBeDisabled();
    });

    await test.step('available username, but no password', async () => {
      await username.fill(uniqueUsername);
      // Tab to trigger the username availability check
      await page.keyboard.press('Tab');
      await expect(page.getByTestId('username-available-icon')).toBeVisible();
      await expect(registerButton).toBeDisabled();
    });

    await test.step('password missing its confirmation, then not matching', async () => {
      await password.fill(TEST_PASSWORDS.VALID);
      await password.blur();
      await expect(registerButton).toBeDisabled();

      await confirmPassword.fill('DifferentPass123!');
      await expect(registerButton).toBeDisabled();
    });

    await test.step('valid form registers the user', async () => {
      await confirmPassword.fill(TEST_PASSWORDS.VALID);
      // Tab away to ensure form validation update
      await page.keyboard.press('Tab');
      await expect(registerButton).toBeEnabled();
      await registerButton.click();

      await expect(page.getByTestId('register-dialog')).toBeHidden();
      await expect(page).toHaveURL('/');
    });

    await test.step('the user is signed in, also after a reload', async () => {
      await expect(page.getByTestId('user-menu-button')).toBeVisible();
      await page.reload();
      await expect(page.getByTestId('user-menu-button')).toBeVisible();
    });
  });

  test('refuses a taken username and offers suggestions to pick from', async ({
    anonymousPage: page,
  }) => {
    // First, create a user via API so we have an existing username to test against
    const existingUsername = `existing${Date.now()}`;
    const registerResponse = await page.request.post(
      `${API_BASE}/api/v1/auth/register`,
      {
        data: {
          username: existingUsername,
          password: TEST_PASSWORDS.EXISTING,
        },
      }
    );
    expect(registerResponse.ok()).toBeTruthy();

    await openRegisterDialog(page);
    const registerButton = page.locator(
      'mat-dialog-container [data-testid="register-button"]'
    );

    await test.step('the taken name is flagged and blocks registration', async () => {
      await page.getByTestId('username-input').fill(existingUsername);

      // Tab to trigger username availability check (more reliable than blur)
      await page.keyboard.press('Tab');
      await expect(page.getByTestId('username-unavailable-icon')).toBeVisible();

      // Fill in password fields with valid passwords
      await page.getByTestId('password-input').fill(TEST_PASSWORDS.VALID);
      await page
        .getByTestId('confirm-password-input')
        .fill(TEST_PASSWORDS.VALID);

      await expect(registerButton).toBeDisabled();
      await expect(page.getByTestId('username-error')).toContainText(
        'Username already taken'
      );
    });

    await test.step('picking a suggestion fills in an available name', async () => {
      await expect(page.getByTestId('username-suggestions')).toBeVisible();
      await page.getByTestId('suggestion-button').first().click();

      // Wait for the suggestions to disappear (selectSuggestion clears them),
      // which proves Angular change detection has flushed the signal updates
      // to the DOM before we read the input value.
      await expect(page.getByTestId('username-suggestions')).toBeHidden();

      const usernameValue = await page
        .getByTestId('username-input')
        .inputValue();
      expect(usernameValue).not.toBe(existingUsername);
      expect(usernameValue).toContain(existingUsername.substring(0, 10)); // Suggestions should be based on original
      await expect(page.getByTestId('username-available-icon')).toBeVisible();
      await expect(registerButton).toBeEnabled();
    });
  });

  test('should have link to login page', async ({ anonymousPage: page }) => {
    await openRegisterDialog(page);

    // Should have a link/button back to login within the dialog
    const loginLink = page.locator(
      'mat-dialog-container button:has-text("Already have an account")'
    );
    await expect(loginLink).toBeVisible();

    // Click should close register dialog and open login dialog
    await loginLink.click();

    // We should still be on home page with a dialog open (now it's the login one)
    await expect(page).toHaveURL('/');
    await expect(
      page.locator('mat-dialog-container h2:has-text("Login")')
    ).toBeVisible();
  });
});
