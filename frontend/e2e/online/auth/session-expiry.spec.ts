import { TEST_PASSWORDS } from '../../common/test-credentials';
import {
  ARRIVAL,
  chapter,
  downloadFromGrid,
  ON_THE_TRAIN,
  TITLE,
  writeAtEnd,
  writeChapter,
} from '../../common/two-devices';
import {
  authenticateUser,
  controlServer,
  createProject,
  expect,
  generateUniqueUsername,
  type Page,
  test,
} from '../fixtures';

/**
 * Where a sign-in leads once the session before it has expired. The
 * anonymousPage fixture never injects a token, so reloads keep whatever
 * session the test left behind.
 */

const PASSWORD = TEST_PASSWORDS.USER;

async function signIn(page: Page, username: string): Promise<void> {
  await page.getByTestId('welcome-login-button').click();
  await page.getByTestId('username-input').fill(username);
  await page.getByTestId('password-input').fill(PASSWORD);
  await page.getByTestId('login-button').click();
  await expect(page.getByTestId('login-dialog')).toBeHidden();
}

/** Leave a session behind that the server no longer accepts. */
async function expireSession(page: Page): Promise<void> {
  await page.evaluate(() =>
    localStorage.setItem('srv:server-1:auth_token', 'expired')
  );
}

test.describe('After an expired session', () => {
  test('the same person returns to their project, somebody else does not', async ({
    anonymousPage: page,
  }) => {
    const ana = generateUniqueUsername('ana');
    const bert = generateUniqueUsername('bert');
    await authenticateUser(page, ana, PASSWORD);
    await authenticateUser(page, bert, PASSWORD);

    await page.goto('/');
    await signIn(page, ana);
    await expect(page.getByTestId('user-menu-button')).toBeVisible();
    await createProject(page, 'Private Novel', 'private-novel');
    const projectUrl = new RegExp(`/${ana}/private-novel`);
    await expect(page).toHaveURL(projectUrl);

    await expireSession(page);
    await page.reload();
    await signIn(page, ana);
    await expect(page).toHaveURL(projectUrl);
    await expect(page.getByTestId('project-tree')).toBeVisible();

    await expireSession(page);
    await page.reload();
    await expect(page.getByTestId('welcome-login-button')).toBeVisible();
    // Trying to get back to it signed out doesn't give it to the next person
    await page.goto(`/${ana}/private-novel`);
    await signIn(page, bert);
    await expect(page.getByTestId('user-menu-button')).toBeVisible();
    await expect(page).toHaveURL('/');
    await expect(page.getByTestId('project-tree')).toHaveCount(0);

    // A page that everybody has is for whoever signs in
    await expireSession(page);
    await page.goto('/messages');
    await signIn(page, ana);
    await expect(page).toHaveURL('/messages');
  });

  test('a chapter in another tab is offline until somebody signs in again', async ({
    anonymousPage: page,
    authenticatedPage: device,
  }) => {
    const { username } = device.testCredentials;
    await createProject(device, TITLE, 'two-tabs');
    await writeChapter(device, 'Arrival', ARRIVAL);

    await page.goto('/');
    await signIn(page, username);
    await downloadFromGrid(page, TITLE);
    await page.getByTestId('element-Arrival').click();
    await expect(chapter(page)).toContainText(ARRIVAL);
    const tab = await page.context().newPage();
    const server = await controlServer(tab);
    await tab.goto(page.url());
    const status = tab.getByTestId('document-sync-status');
    await expect(status).toContainText('Document synced');

    await page.goto('/');
    await page.getByTestId('user-menu-button').click();
    await page.getByTestId('logout-menu-item').click();
    await expect(page.getByTestId('welcome-login-button')).toBeVisible();
    await server.breakConnections();
    await expect(status).toContainText('Offline');
    await writeAtEnd(tab, ON_THE_TRAIN);

    await signIn(page, username);
    await expect(chapter(device)).toContainText(ON_THE_TRAIN);
    await expect(status).toContainText('Document synced');
  });

  test('a used sign-in code says so and leaves the next sign-in alone', async ({
    anonymousPage: page,
  }) => {
    const ana = generateUniqueUsername('ana');
    await authenticateUser(page, ana, PASSWORD);
    await page.goto('/');
    await expireSession(page);

    // What a reload during a GitHub sign-in opens: its code is spent
    await page.goto('/oauth/callback?code=used');
    await expect(page.getByTestId('oauth-callback-error')).toBeVisible();

    await page.goto('/');
    await signIn(page, ana);
    await expect(page.getByTestId('user-menu-button')).toBeVisible();
    await expect(page).toHaveURL('/');
    await page.reload();
    await expect(page.getByTestId('user-menu-button')).toBeVisible();
  });
});
