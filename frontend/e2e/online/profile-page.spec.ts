/**
 * The profile page and the pictures that people choose for themselves, against
 * the real backend.
 *
 * Covers:
 * - A picture shows at once, reaches the person's other devices and can be
 *   replaced and removed
 * - A visitor opens the public projects that a profile lists, no others
 * - A visitor of a public project sees the pictures of those who commented
 */
import { type Locator, type Page } from '@playwright/test';

import {
  type AuthenticatedPage,
  createProject,
  expect,
  getApiBaseUrl,
  test,
} from './fixtures';

type Colour = 'crimson' | 'navy';

/** The picture of the person whose profile page is open. */
const ownPicture = (page: Page): Locator =>
  page.getByTestId('profile-content').locator('app-user-avatar img');

/** Opens the window for one's picture on one's own profile page. */
async function editPicture(page: Page): Promise<Locator> {
  await page.locator('button.user-avatar-container').click();
  return page.getByRole('dialog', { name: 'Edit Avatar' });
}

/** Chooses a picture of one colour, on one's own profile page. */
async function choosePicture(page: Page, colour: Colour): Promise<void> {
  const base64 = await page.evaluate(fill => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 400;
    const context = canvas.getContext('2d')!;
    context.fillStyle = fill;
    context.fillRect(0, 0, 400, 400);
    return canvas.toDataURL('image/png').split(',')[1];
  }, colour);
  const dialog = await editPicture(page);
  await page.locator('#edit-avatar-file-input').setInputFiles({
    name: 'me.png',
    mimeType: 'image/png',
    buffer: Buffer.from(base64, 'base64'),
  });
  const save = dialog.getByRole('button', { name: 'Save' });
  // Once the picture has been cut
  await expect(save).toBeEnabled();
  await save.click();
  await expect(dialog).toBeHidden();
}

/** Waits until a picture of this colour is shown, not the drawn pattern. */
async function expectPicture(image: Locator, colour: Colour): Promise<void> {
  await expect(image).toHaveAttribute('src', /^blob:/);
  await expect
    .poll(() =>
      image.evaluate(async (element: HTMLImageElement) => {
        await element.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 9;
        const context = canvas.getContext('2d')!;
        context.drawImage(element, 0, 0, 9, 9);
        const [red, , blue] = context.getImageData(4, 4, 1, 1).data;
        return red > blue ? 'crimson' : 'navy';
      })
    )
    .toBe(colour);
}

/** Waits until the pattern is shown that is drawn from the username. */
const expectPattern = (image: Locator): Promise<void> =>
  expect(image).toHaveAttribute('src', /^data:/);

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
  test('a picture shows at once, and on other devices', async ({
    authenticatedPage: page,
    browser,
  }) => {
    test.slow();
    const address = `/${page.testCredentials.username}`;
    // The same account in another browser, with storage of its own
    const context = await browser.newContext({
      storageState: await page.context().storageState(),
    });
    const other = await context.newPage();
    try {
      await page.goto(address);
      await expectPattern(ownPicture(page));
      await other.goto(address);
      await expectPattern(ownPicture(other));

      // The first one
      await choosePicture(page, 'crimson');
      await expectPicture(ownPicture(page), 'crimson');
      await other.reload();
      await expectPicture(ownPicture(other), 'crimson');

      // Another one in its place
      await choosePicture(page, 'navy');
      await expectPicture(ownPicture(page), 'navy');
      await other.reload();
      await expectPicture(ownPicture(other), 'navy');

      // None any more, here and in the menu on the bookshelf
      const dialog = await editPicture(page);
      await page.getByTestId('edit-avatar-remove').click();
      await expect(dialog).toBeHidden();
      await expectPattern(ownPicture(page));
      await other.goto('/');
      await expectPattern(
        other.getByTestId('user-menu-button').locator('app-user-avatar img')
      );
      await page.reload();
      await expectPattern(ownPicture(page));
    } finally {
      await context.close();
    }
  });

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

  test('a visitor of a public project sees who wrote a comment', async ({
    authenticatedPage: page,
    anonymousPage: visitor,
  }) => {
    const { username } = page.testCredentials;
    await createProject(page, 'Open Book', 'open-book');
    await expect(page.getByTestId('element-README')).toBeVisible();
    await send(page, 'PUT', `projects/${username}/open-book`, {
      isPublic: true,
      publicComments: true,
    });
    await send(page, 'POST', `comments/${username}/open-book`, {
      id: crypto.randomUUID(),
      documentId: `${username}:open-book:readme-001`,
      text: 'Is this the beginning?',
    });
    const comment = visitor.getByTestId('comment-panel-thread');
    const picture = comment.locator('app-user-avatar img');
    // The app and the server have different addresses here, so the link names
    // the server
    const link =
      `/public/${username}/open-book/document/readme-001` +
      `?server=${encodeURIComponent(getApiBaseUrl())}`;
    const open = async () => {
      await visitor.goto(link);
      await visitor.getByTestId('toolbar-comments').click();
      await expect(comment).toContainText('Is this the beginning?');
    };

    await open();
    await expectPattern(picture);

    await page.goto(`/${username}`);
    await choosePicture(page, 'navy');
    await open();
    await expectPicture(picture, 'navy');
  });
});
