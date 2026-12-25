/**
 * Collaborator Role Changes - Online Mode
 *
 * The app opens a project from its local cache, so a role the owner changed
 * must still reach the collaborator: on the first reload when they were away,
 * and without a reload while they have the project open.
 */
import { type Page } from '@playwright/test';

import { generateUniqueSlug } from '../common';
import { TEST_PASSWORDS } from '../common/test-credentials';
import { expect, test } from './fixtures';

type ApiCall = <T>(
  method: string,
  path: string,
  token: string | null,
  body?: unknown
) => Promise<T>;

/** Calls the test backend from inside the page. */
async function createApi(page: Page): Promise<{ url: string; call: ApiCall }> {
  const url = await page.evaluate(() => {
    const config = JSON.parse(
      localStorage.getItem('inkweld-app-config') ?? '{}'
    ) as { configurations?: Array<{ serverUrl?: string }> };
    return config.configurations?.find(c => c.serverUrl)?.serverUrl ?? '';
  });
  const call: ApiCall = <T>(
    method: string,
    path: string,
    token: string | null,
    body?: unknown
  ) =>
    page.evaluate(
      async ({ url, method, path, token, body }) => {
        const res = await fetch(`${url}/api/v1${path}`, {
          method,
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`${method} ${path}: ${res.status}`);
        return (await res.json()) as unknown;
      },
      { url, method, path, token, body }
    ) as Promise<T>;
  return { url, call };
}

test('a changed role reaches the collaborator without a second reload', async ({
  authenticatedPage: page,
  browser,
}) => {
  test.slow();
  const { url, call } = await createApi(page);
  const ownerToken = await page.evaluate(() =>
    localStorage.getItem('srv:server-1:auth_token')
  );

  const username = `collab-${Date.now()}`;
  const { token } = await call<{ token: string }>(
    'POST',
    '/auth/register',
    null,
    { username, password: TEST_PASSWORDS.USER }
  );
  const slug = generateUniqueSlug('role-change');
  const project = await call<{ id: string; username: string }>(
    'POST',
    '/projects',
    ownerToken,
    { slug, title: 'Role Change Test' }
  );
  const collaborators = `/collaboration/${project.username}/${slug}/collaborators`;
  await call('POST', collaborators, ownerToken, { username, role: 'viewer' });
  await call('POST', `/collaboration/invitations/${project.id}/accept`, token);
  const members = await call<Array<{ userId: string; username: string }>>(
    'GET',
    collaborators,
    ownerToken
  );
  const memberPath = `${collaborators}/${members.find(m => m.username === username)?.userId}`;
  const setRole = (role: 'viewer' | 'editor') =>
    call('PATCH', memberPath, ownerToken, { role });

  const context = await browser.newContext();
  try {
    await context.addInitScript(
      ({ token, url }) => {
        localStorage.setItem(
          'inkweld-app-config',
          JSON.stringify({
            version: 2,
            activeConfigId: 'server-1',
            configurations: [
              {
                id: 'server-1',
                type: 'server',
                displayName: 'Test Server',
                serverUrl: url,
                addedAt: 1,
                lastUsedAt: 1,
              },
            ],
          })
        );
        localStorage.setItem('srv:server-1:auth_token', token);
        localStorage.setItem('inkweld-tutorial-autostart', 'off');
      },
      { token, url }
    );
    const collaborator = await context.newPage();
    const projectUrl = `/${project.username}/${slug}`;
    const tree = collaborator.getByTestId('project-tree');
    // Only shown to people who can edit the project
    const createButton = collaborator.getByTestId('create-new-element');

    await test.step('a viewer opens the project', async () => {
      // A project opens from its URL only once it is on this device
      await collaborator.goto('/');
      await collaborator
        .getByTestId('project-card')
        .filter({ hasText: 'Role Change Test' })
        .first()
        .click();
      const begin = collaborator.getByTestId('cover-open-begin');
      await begin.click(); // downloads the project
      await expect(begin).toHaveText('Begin');
      await begin.click();
      await expect(tree).toBeVisible();
      await expect(createButton).toBeHidden();
    });

    await test.step('made an editor while away: one load is enough', async () => {
      await collaborator.goto('about:blank');
      await setRole('editor');
      await collaborator.goto(projectUrl);
      await expect(createButton).toBeVisible();
    });

    await test.step('made a viewer while away: one load is enough', async () => {
      await collaborator.goto('about:blank');
      await setRole('viewer');
      await collaborator.goto(projectUrl);
      await expect(tree).toBeVisible();
      await expect(createButton).toBeHidden();
    });

    await test.step('role changes reach the open project', async () => {
      await setRole('editor');
      await expect(createButton).toBeVisible();
      await setRole('viewer');
      await expect(createButton).toBeHidden();
    });

    await test.step("a proxy's 404 for a stopped server changes nothing", async () => {
      await setRole('editor');
      await expect(createButton).toBeVisible();
      const projectApi = `${url}/api/v1/projects${projectUrl}`;
      await collaborator.route(projectApi, route =>
        route.fulfill({ status: 404, body: '404 page not found' })
      );
      const answered = collaborator.waitForResponse(projectApi);
      await collaborator.reload();
      await answered;
      await expect(createButton).toBeVisible();
      await collaborator.unroute(projectApi);
    });

    await test.step('removal makes the open project read-only', async () => {
      await call('DELETE', memberPath, ownerToken);
      await expect(createButton).toBeHidden();
    });

    await test.step('and it stays read-only after a reload', async () => {
      await collaborator.reload();
      await expect(tree).toBeVisible();
      await expect(createButton).toBeHidden();
    });

    await test.step('so does deleting the project', async () => {
      await call('POST', collaborators, ownerToken, {
        username,
        role: 'editor',
      });
      await call(
        'POST',
        `/collaboration/invitations/${project.id}/accept`,
        token
      );
      await collaborator.reload();
      await expect(createButton).toBeVisible();
      await call('DELETE', `/projects${projectUrl}`, ownerToken);
      await expect(createButton).toBeHidden();
    });
  } finally {
    await context.close();
  }
});
