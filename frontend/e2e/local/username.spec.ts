/**
 * Usernames - Local Mode
 *
 * The username is part of every project address. A space or an umlaut is
 * encoded there (/Anna%20Lee/my-novel), and a project page that compared the
 * two as they stand took the open project for another one: its tree went
 * empty and nothing opened any more.
 */
import { type Page } from '@playwright/test';

import { createProjectWithTwoSteps } from '../common/test-helpers';
import { expect, test } from './fixtures';

/** A Browser profile with this username, and no server. */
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
});
