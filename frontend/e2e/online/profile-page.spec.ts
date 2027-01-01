/**
 * The profile page, against the real backend: a visitor opens the public
 * projects that it lists, no others.
 */
import {
  type AuthenticatedPage,
  createProject,
  expect,
  getApiBaseUrl,
  test,
} from './fixtures';

/** Sends a change as the person who is signed in on the page. */
async function send(
  page: AuthenticatedPage,
  method: 'PATCH' | 'POST' | 'PUT',
  path: string,
  data: object
): Promise<void> {
  const token = await page.evaluate(() =>
    localStorage.getItem('srv:server-1:auth_token')
  );
  const response = await page.request.fetch(
    `${getApiBaseUrl()}/api/v1/${path}`,
    { method, data, headers: { Authorization: `Bearer ${token}` } }
  );
  expect(response.ok()).toBe(true);
}

test.describe('Profile page', () => {
  test('a visitor opens the public projects that it lists, no others', async ({
    authenticatedPage: page,
    anonymousPage: visitor,
  }) => {
    const { username } = page.testCredentials;
    await createProject(page, 'Open Book', 'open-book');
    await createProject(page, 'Secret Draft', 'secret-draft');
    await send(page, 'PUT', `projects/${username}/open-book`, {
      isPublic: true,
    });
    await send(page, 'PATCH', 'users/me', {
      profileVisibility: 'public',
      projectsVisibility: 'public',
    });

    await visitor.goto(`/${username}`);
    const projects = visitor.getByTestId('profile-project');
    await expect(projects).toHaveCount(2);
    await expect(projects.filter({ hasText: 'Secret Draft' })).toBeVisible();
    await expect(
      visitor.getByRole('link', { name: /Secret Draft/ })
    ).toHaveCount(0);

    await visitor.getByRole('link', { name: /Open Book/ }).click();
    await expect(visitor).toHaveURL(
      new RegExp(`/public/${username}/open-book`)
    );
    await expect(visitor.getByTestId('home-tab-content')).toContainText(
      'Open Book'
    );
  });
});
