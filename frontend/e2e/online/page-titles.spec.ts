/**
 * Page Title Tests - Online Mode
 *
 * The browser tab shows the open project's name, and the page's own title
 * again after leaving it.
 */
import { createProject, expect, test } from './fixtures';

test.describe('Page Titles', () => {
  test('should show the project name while the project is open', async ({
    authenticatedPage: page,
  }) => {
    await createProject(page, 'My Novel', `title-test-${Date.now()}`);
    await expect(page).toHaveTitle(/My Novel/);

    // Leave inside the app: a full load would start with a fresh title.
    await page.getByTestId('sidebar-exit-button').click();
    await expect(page).toHaveURL('/');
    await expect(page).toHaveTitle('Home');
  });
});
