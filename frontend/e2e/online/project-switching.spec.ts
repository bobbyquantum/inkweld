/**
 * Project Switching Regression Tests - Online Mode
 *
 * Tests that verify project switching works correctly without
 * tab cache leaking between projects.
 *
 * Bug being prevented:
 * - When switching between projects on the bookshelf,
 *   tabs from the previous project may appear in the new project,
 *   potentially causing navigation to the wrong project.
 */
import { openProjectFromGrid } from '../common/test-helpers';
import { createProject, expect, type Page, test } from './fixtures';

/** The project with this title is open, not another one. */
async function expectOpenProject(
  page: Page,
  title: string,
  slug: string
): Promise<void> {
  await expect(page.getByTestId('project-tree')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/${slug}(/|$)`));
  await expect(page).toHaveTitle(new RegExp(title));
}

test.describe('Project Switching Bug Prevention', () => {
  test('opens the chosen project, without tabs from the previous one', async ({
    authenticatedPage: page,
  }) => {
    const { username } = page.testCredentials;
    const home = page.getByTestId('home-tab-content');
    const readmeTab = page.getByTestId('tab-README');

    await createProject(page, 'Beta Project', 'beta');
    await expectOpenProject(page, 'Beta Project', 'beta');
    await createProject(page, 'Alpha Project', 'alpha');
    await expectOpenProject(page, 'Alpha Project', 'alpha');

    const switchTo = async (title: string) => {
      await page.getByTestId('sidebar-exit-button').click();
      await page.waitForURL('/');
      await openProjectFromGrid(
        page,
        page.getByRole('button', { name: `Open project ${title}` })
      );
    };

    await test.step('open a document in Alpha', async () => {
      await page.getByTestId('element-README').click();
      await expect(page).toHaveURL(/\/alpha\/document\/[^/]+$/);
      await expect(readmeTab).toBeVisible();
    });

    await test.step('Beta, opened from the project list, has none of its tabs', async () => {
      await switchTo('Beta Project');
      await expectOpenProject(page, 'Beta Project', 'beta');
      await expect(home).toBeVisible();
      await expect(readmeTab).toHaveCount(0);
    });

    await test.step('back in Alpha, its own document is open', async () => {
      await switchTo('Alpha Project');
      await expectOpenProject(page, 'Alpha Project', 'alpha');
      await expect(page).toHaveURL(/\/alpha\/document\/[^/]+$/);
      await expect(readmeTab).toBeVisible();
    });

    await test.step('the same holds when loading each project by its URL', async () => {
      await page.goto(`/${username}/beta`);
      await expectOpenProject(page, 'Beta Project', 'beta');
      await expect(home).toBeVisible();
      await expect(readmeTab).toHaveCount(0);

      await page.goto(`/${username}/alpha`);
      await expectOpenProject(page, 'Alpha Project', 'alpha');
    });
  });
});
