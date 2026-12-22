import { TEST_PASSWORDS } from '../../common/test-credentials';
import { expect, getApiBaseUrl, test } from '../fixtures';

const API_BASE = getApiBaseUrl();

test.describe('User Login', () => {
  test('should login with valid credentials and stay signed in after a refresh', async ({
    anonymousPage: page,
  }) => {
    // Create a user first via API (similar to authenticatedPage fixture)
    const testUsername = `login-test-${Date.now()}`;
    const testPassword = TEST_PASSWORDS.USER;

    const registerResponse = await page.request.post(
      `${API_BASE}/api/v1/auth/register`,
      {
        data: {
          username: testUsername,
          password: testPassword,
        },
      }
    );
    expect(registerResponse.ok()).toBeTruthy();

    // Now go to home page and open login dialog
    await page.goto('/');

    // Click login button to open dialog
    await page.getByTestId('welcome-login-button').click();

    // Wait for login dialog to appear
    await expect(page.getByTestId('login-dialog')).toBeVisible();

    // Fill login form with the newly created user credentials
    await page.getByTestId('username-input').click();
    await page.getByTestId('username-input').fill(testUsername);
    await page.getByTestId('password-input').click();
    await page.getByTestId('password-input').fill(testPassword);

    // Submit the form
    await page.getByTestId('login-button').click();

    // Wait for dialog to close and user to be logged in
    await expect(page.getByTestId('login-dialog')).toBeHidden();

    // Should be on home page and authenticated
    await expect(page).toHaveURL('/');
    await expect(page.getByTestId('user-menu-button')).toBeVisible();

    // The anonymousPage fixture never injects a token, so only the session
    // that the login stored can keep the user signed in
    await page.reload();
    await expect(page.getByTestId('user-menu-button')).toBeVisible();
    await expect(page).toHaveURL('/');
  });

  test('should show error with invalid credentials', async ({
    anonymousPage: page,
  }) => {
    // Use a non-existent user with wrong password - should show same error
    const testUsername = `invalid-creds-${Date.now()}`;

    // Go to home page and open login dialog
    await page.goto('/');
    await page.getByTestId('welcome-login-button').click();

    // Wait for login dialog to appear
    await expect(page.getByTestId('login-dialog')).toBeVisible();

    // Fill login form with wrong password
    await page.getByTestId('username-input').click();
    await page.getByTestId('username-input').fill(testUsername);
    await page.getByTestId('password-input').click();
    await page.getByTestId('password-input').fill(TEST_PASSWORDS.WRONG);

    // Wait for button to be enabled (OAuth providers loaded)
    await expect(page.getByTestId('login-button')).toBeEnabled();

    // Click the login button and wait for the response
    const [response] = await Promise.all([
      page.waitForResponse(
        resp =>
          resp.url().includes('/api/v1/auth/login') && resp.status() === 401
      ),
      page.getByTestId('login-button').click(),
    ]);

    // Verify we got a 401
    expect(response.status()).toBe(401);

    // Wait for the error to appear in the UI
    await expect(page.getByTestId('password-error')).toBeVisible();
    await expect(page.getByTestId('password-error')).toContainText(
      'Invalid username or password'
    );

    // Dialog should still be open
    await expect(page.getByTestId('login-dialog')).toBeVisible();
  });
});
