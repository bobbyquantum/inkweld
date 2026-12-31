import { TEST_PASSWORDS } from '../../common/test-credentials';
import {
  authenticateUser,
  createProject,
  expect,
  generateUniqueUsername,
  type Page,
  test,
} from '../fixtures';

/**
 * Signing out on a computer that others use too: at once, whatever the server
 * does, and without keeping back what it doesn't have yet.
 */

async function signOut(page: Page): Promise<void> {
  await page.getByTestId('user-menu-button').click();
  await page.getByTestId('logout-menu-item').click();
  await expect(page.getByTestId('welcome-login-button')).toBeVisible();
}

test.describe('Signing out', () => {
  test('inside a project still sends the automatic snapshot', async ({
    authenticatedPage: page,
  }) => {
    await createProject(page, 'Last Page', 'last-page');
    await page.getByTestId('element-README').click();
    await page.locator('ngx-editor .ProseMirror').click();
    await page.keyboard.insertText('Written just before signing out.');

    const answer = page.waitForResponse(
      response =>
        response.url().includes('/api/v1/snapshots/') &&
        response.request().method() === 'POST'
    );
    await signOut(page);
    expect((await answer).status()).toBe(201);
  });

  test('works while the server gives no answer', async ({
    anonymousPage: page,
  }) => {
    const token = await authenticateUser(
      page,
      generateUniqueUsername('leaver'),
      TEST_PASSWORDS.USER
    );
    await page.goto('/');
    // By now the app has its answer that nobody is signed in
    await expect(page.getByTestId('welcome-login-button')).toBeVisible();
    await page.evaluate(
      value => localStorage.setItem('srv:server-1:auth_token', value),
      token
    );
    await page.reload();
    await expect(page.getByTestId('user-menu-button')).toBeVisible();

    await page.route('**/api/**', () => {});
    await signOut(page);

    await page.unroute('**/api/**');
    await page.reload();
    await expect(page.getByTestId('welcome-login-button')).toBeVisible();
    await expect(page.getByTestId('user-menu-button')).toHaveCount(0);
  });
});
