/**
 * Usernames - Local Mode
 *
 * The username is part of every project address. A space or an umlaut is
 * encoded there (/Anna%20Lee/my-novel), and a project page that compared the
 * two as they stand took the open project for another one: its tree went
 * empty and nothing opened any more. The welcome screen doesn't take such
 * names now, but profiles from before keep theirs.
 */
import { type Page } from '@playwright/test';

import { createProjectWithTwoSteps } from '../common/test-helpers';
import { expect, test } from './fixtures';

/** The app as somebody meets it who has no profile yet. */
async function openFirstVisit(page: Page): Promise<void> {
  await page.route('**/api/**', route => route.abort('failed'));
  await page.addInitScript(() => {
    localStorage.setItem('inkweld-tutorial-autostart', 'off');
  });
  await page.goto('/');
  await page.getByTestId('local-mode-button').click();
}

/** A Browser profile that was added before usernames had a rule. */
async function openWithOldProfile(page: Page, username: string): Promise<void> {
  await page.route('**/api/**', route => route.abort('failed'));
  await page.addInitScript(name => {
    localStorage.setItem('inkweld-tutorial-autostart', 'off');
    if (localStorage.getItem('inkweld-app-config')) return;
    const now = new Date().toISOString();
    localStorage.setItem(
      'inkweld-app-config',
      JSON.stringify({
        version: 2,
        activeConfigId: 'local',
        configurations: [
          {
            id: 'local',
            type: 'local',
            displayName: 'Browser',
            userProfile: { name: 'Anna', username: name },
            addedAt: now,
            lastUsedAt: now,
          },
        ],
      })
    );
  }, username);
  await page.goto('/');
}

/** "Add profile" in the user menu, up to the Browser form. */
async function addBrowserProfile(page: Page): Promise<void> {
  await page.getByTestId('user-menu-button').click();
  await page.locator('.switcher-toggle').click();
  await page.getByTestId('add-profile-button').click();
  await page.getByTestId('local-mode-button').click();
}

test.describe('Usernames', () => {
  for (const username of ['Anna Lee', 'müller', 'admin']) {
    test(`a writer called "${username}" can work in their project`, async ({
      page,
    }) => {
      await openWithOldProfile(page, username);
      await createProjectWithTwoSteps(page, 'My Novel', 'my-novel');
      const start = `/${encodeURIComponent(username)}/my-novel`;
      const editor = page.locator('.ProseMirror');

      await test.step('a document opens, and the tree stays', async () => {
        await page.getByTestId('element-README').click();
        await editor.click();
        await editor.pressSequentially('Written by Anna. ');
        await expect(editor).toContainText('Written by Anna.');
        await expect(page.getByTestId('element-README')).toBeVisible();
        await expect(page).toHaveURL(new RegExp(`${start}/document/`));
      });

      await test.step('Back leads to Home, and Forward to the document', async () => {
        await page.goBack();
        await expect(page).toHaveURL(new RegExp(`${start}$`));
        await expect(page.getByTestId('home-tab-content')).toBeVisible();
        await page.goForward();
        await expect(editor).toContainText('Written by Anna.');
      });

      await test.step('the project opens where it was left', async () => {
        await page.goto(start);
        await expect(page).toHaveURL(new RegExp(`${start}/document/`));
        await expect(editor).toContainText('Written by Anna.');
      });

      await test.step('on a phone too, which has no tab bar', async () => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(start);
        await expect(page).toHaveURL(new RegExp(`${start}/document/`));
        await expect(editor).toContainText('Written by Anna.');
      });
    });
  }

  test('the welcome screen takes usernames that fit an address', async ({
    page,
  }) => {
    await openFirstVisit(page);
    const username = page.getByTestId('local-username-input');
    const problem = page.getByTestId('username-problem');
    const start = page.getByTestId('start-local-button');

    await username.fill('Anna Lee');
    await expect(problem).toContainText('letters a to z');
    await expect(start).toBeDisabled();

    await username.fill('public');
    await expect(problem).toContainText('reserved');
    await expect(start).toBeDisabled();

    await username.fill('anna-lee');
    await expect(problem).toBeHidden();
    await start.click();
    await createProjectWithTwoSteps(page, 'My Novel', 'my-novel');
    await expect(page).toHaveURL(/\/anna-lee\/my-novel$/);
  });

  test('a second Browser profile needs a username of its own', async ({
    page,
  }) => {
    await openFirstVisit(page);
    await page.getByTestId('local-displayname-input').fill('Jane Doe');
    await page.getByTestId('start-local-button').click();
    await createProjectWithTwoSteps(page, 'My Novel', 'my-novel');
    await page.goto('/');

    await test.step('without one, the first profile opens as it was', async () => {
      await addBrowserProfile(page);
      await expect(page.getByTestId('local-username-hint')).toContainText(
        'already has a Browser profile with the username @local'
      );
      await page.getByTestId('local-displayname-input').fill('J. D. Black');
      await expect(page.getByTestId('start-local-button')).toHaveText(
        'Open Browser profile'
      );
      await page.getByTestId('start-local-button').click();
      await expect(page.getByTestId('project-card').first()).toBeVisible();
      await page.getByTestId('user-menu-button').click();
      await expect(page.getByText('Jane Doe')).toBeVisible();
      await expect(page.getByText('J. D. Black')).toHaveCount(0);
      await page.keyboard.press('Escape');
    });

    await test.step('with one, a new profile starts empty', async () => {
      await addBrowserProfile(page);
      await page.getByTestId('local-username-input').fill('jd-black');
      await page.getByTestId('local-displayname-input').fill('J. D. Black');
      await expect(page.getByTestId('start-local-button')).toHaveText(
        'Create Browser profile'
      );
      await page.getByTestId('start-local-button').click();
      await expect(page.getByTestId('create-new-project-button')).toBeVisible();
      await expect(page.getByTestId('project-card')).toHaveCount(0);
    });
  });
});
