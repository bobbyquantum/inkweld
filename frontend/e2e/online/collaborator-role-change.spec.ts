/**
 * Collaborator Role Changes - Online Mode
 *
 * The app opens a project from its local cache, so a role the owner changed
 * must still reach the collaborator: on the first reload when they were away,
 * and without a reload while they have the project open. What they wrote before
 * that and the server refuses since then has to be named.
 */
import { type Browser, type Page } from '@playwright/test';

import { generateUniqueSlug } from '../common';
import { TEST_PASSWORDS } from '../common/test-credentials';
import {
  ARRIVAL,
  chapter,
  downloadFromGrid,
  ON_THE_TRAIN,
  TITLE,
  writeAtEnd,
  writeChapter,
} from '../common/two-devices';
import { controlServer, createProject, expect, test } from './fixtures';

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

/**
 * Invites a new user to a project of the page's owner. They are signed in in a
 * browser of their own.
 */
async function invite(
  page: Page,
  browser: Browser,
  projectUrl: string,
  role: 'viewer' | 'editor'
) {
  const { url, call } = await createApi(page);
  const ownerToken = await page.evaluate(() =>
    localStorage.getItem('srv:server-1:auth_token')
  );
  const project = await call<{ id: string }>(
    'GET',
    `/projects${projectUrl}`,
    ownerToken
  );

  const username = `collab-${Date.now()}`;
  const { token } = await call<{ token: string }>(
    'POST',
    '/auth/register',
    null,
    { username, password: TEST_PASSWORDS.USER }
  );
  const collaborators = `/collaboration${projectUrl}/collaborators`;
  await call('POST', collaborators, ownerToken, { username, role });
  await call('POST', `/collaboration/invitations/${project.id}/accept`, token);
  const members = await call<Array<{ userId: string; username: string }>>(
    'GET',
    collaborators,
    ownerToken
  );
  const memberPath = `${collaborators}/${members.find(m => m.username === username)?.userId}`;
  const setRole = (role: 'viewer' | 'editor') =>
    call('PATCH', memberPath, ownerToken, { role });

  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 },
  });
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
  return {
    url,
    call,
    ownerToken,
    username,
    token,
    project,
    collaborators,
    memberPath,
    setRole,
    context,
  };
}

test('a changed role reaches the collaborator without a second reload', async ({
  authenticatedPage: page,
  browser,
}) => {
  test.slow();
  const slug = generateUniqueSlug('role-change');
  const projectUrl = `/${page.testCredentials.username}/${slug}`;
  await createProject(page, 'Role Change Test', slug);
  const {
    url,
    call,
    ownerToken,
    username,
    token,
    project,
    collaborators,
    memberPath,
    setRole,
    context,
  } = await invite(page, browser, projectUrl, 'viewer');
  try {
    const collaborator = await context.newPage();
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

test('what somebody wrote before they were made a viewer is named', async ({
  authenticatedPage: owner,
  browser,
}) => {
  test.slow();
  const slug = generateUniqueSlug('made-a-viewer');
  await createProject(owner, TITLE, slug);
  await writeChapter(owner, 'Arrival', ARRIVAL);
  const { setRole, context } = await invite(
    owner,
    browser,
    `/${owner.testCredentials.username}/${slug}`,
    'editor'
  );
  try {
    const coAuthor = await context.newPage();
    const server = await controlServer(coAuthor);
    const bar = coAuthor.getByTestId('not-saved-bar');
    const status = coAuthor.getByTestId('document-sync-status');

    /** They write on the train, and are made a viewer meanwhile. */
    const writeAway = async (text: string) => {
      await server.takeDown();
      await coAuthor.reload();
      await expect(chapter(coAuthor)).toContainText(ARRIVAL);
      await writeAtEnd(coAuthor, text);
      await setRole('viewer');
      await server.bringUp();
      await coAuthor.reload();
      await expect(coAuthor.locator('mat-snack-bar-container')).toContainText(
        'You can only view this project now'
      );
      await expect(bar).toContainText('only on this device');
      await expect(status).toContainText('Not in the project');
      await expect(chapter(coAuthor)).toContainText(text);
    };

    await coAuthor.goto('/');
    await downloadFromGrid(coAuthor, TITLE);
    await coAuthor.getByTestId('element-Arrival').click();
    await expect(chapter(coAuthor)).toContainText(ARRIVAL);

    await writeAway(ON_THE_TRAIN);
    await expect(chapter(owner)).not.toContainText(ON_THE_TRAIN);

    // Allowed to write again, it gets there without anything being done
    await setRole('editor');
    await expect(chapter(owner)).toContainText(ON_THE_TRAIN);
    await expect(bar).toBeHidden();
    await expect(status).toContainText('Document synced');

    await writeAway(' And something else.');
    await coAuthor.getByTestId('not-saved-details').click();
    const dialog = coAuthor.getByTestId('confirmation-dialog');
    await expect(dialog).toContainText('Arrival');
    await dialog.getByRole('button', { name: 'Discard my changes' }).click();
    await expect(chapter(coAuthor)).toContainText(ON_THE_TRAIN);
    await expect(chapter(coAuthor)).not.toContainText('something else');
    await expect(status).toContainText('Document synced');
    await expect(bar).toBeHidden();
  } finally {
    await context.close();
  }
});
