import { type Page } from '@playwright/test';

import {
  controlSync,
  createProject,
  expect,
  fillTagDialog,
  openProjectFromGrid,
  openTagDialog,
  test,
} from './fixtures';

/**
 * Two devices that change the same thing before either has seen the other's
 * change, as when one of them was offline for a while. A timeline, a tag and
 * the list of what is pinned are one entry each in the lists of the project:
 * what either side changed has to be in it afterwards.
 */

/** Makes a chapter or a timeline, which opens. */
async function createElement(
  page: Page,
  type: 'item' | 'timeline',
  name: string
): Promise<void> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId(`element-type-${type}`).click();
  await page.getByTestId('element-name-input').fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(page.getByTestId(`element-${name}`)).toBeVisible();
}

function eventNamed(page: Page, title: string) {
  return page.getByRole('button', { name: `${title}, ` });
}

async function addEvent(
  page: Page,
  title: string,
  year: number
): Promise<void> {
  await page.getByTestId('timeline-add-event').click();
  const field = page.getByTestId('timeline-event-title');
  // The dialog is ready for typing once it has moved focus to the title.
  await expect(field).toBeFocused();
  await field.fill(title);
  await page.getByTestId('timeline-event-start-unit-0').fill(String(year));
  await page.getByTestId('timeline-event-save').click();
  await expect(eventNamed(page, title)).toBeVisible();
}

async function openMenuOf(page: Page, name: string): Promise<void> {
  await page.getByTestId(`element-${name}`).click({ button: 'right' });
  await expect(page.getByTestId('context-menu')).toBeVisible();
}

async function renameElement(
  page: Page,
  name: string,
  newName: string
): Promise<void> {
  await openMenuOf(page, name);
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await expect(page.getByTestId('rename-input')).toHaveValue(name);
  await page.getByTestId('rename-input').fill(newName);
  await page.getByTestId('rename-confirm-button').click();
  await expect(page.getByTestId(`element-${newName}`)).toBeVisible();
}

async function pin(page: Page, name: string): Promise<void> {
  await openMenuOf(page, name);
  await page.getByTestId('context-menu-pin').click();
  await expect(page.getByTestId(`pinned-${name}`)).toBeVisible();
}

async function openTags(page: Page): Promise<void> {
  await page.getByTestId('sidebar-settings-button').click();
  await page.getByTestId('nav-tags').click();
  await expect(page.getByTestId('tags-tab')).toBeVisible();
}

/** The row of the tag that the test has made, in the list of all tags. */
function tagRow(page: Page, name: string) {
  return page.locator('[data-testid^="tag-row-"]').filter({ hasText: name });
}

async function editTag(
  page: Page,
  name: string,
  change: () => Promise<void>
): Promise<void> {
  await tagRow(page, name).getByTestId('edit-tag-button').click();
  await expect(page.getByTestId('tag-name-input')).toHaveValue(name);
  await change();
  await page.getByTestId('tag-dialog-save').click();
  await expect(page.getByTestId('tag-dialog-content')).toHaveCount(0);
}

test.describe('Changes that two devices make apart', () => {
  test('are all kept when the devices meet again', async ({
    authenticatedPage: first,
    browser,
  }) => {
    const firstSync = await controlSync(first);
    await createProject(first, 'Apart', `apart-${Date.now()}`);
    await createElement(first, 'item', 'Arrival');
    await createElement(first, 'item', 'Storm');
    await openTags(first);
    await openTagDialog(first);
    await fillTagDialog(first, 'Harbour');
    await first.getByTestId('tag-dialog-save').click();
    await expect(tagRow(first, 'Harbour')).toBeVisible();
    await createElement(first, 'timeline', 'History');
    await first.getByTestId('timeline-setup-system-gregorian').check();
    await first.getByTestId('timeline-setup-commit').click();
    await addEvent(first, 'Coronation', 1200);

    // The same account in another browser, with storage of its own.
    const context = await browser.newContext({
      storageState: await first.context().storageState(),
    });
    try {
      const second = await context.newPage();
      const secondSync = await controlSync(second);
      await second.goto('/');
      // The first press downloads the project to this device.
      await openProjectFromGrid(second);
      const begin = second.getByTestId('cover-open-begin');
      await expect(begin).toHaveText('Begin');
      await begin.click();
      await second.getByTestId('element-History').click();
      await expect(eventNamed(second, 'Coronation')).toBeVisible();

      firstSync.hold();
      secondSync.hold();
      await addEvent(first, 'Fair', 1206);
      await renameElement(first, 'History', 'Chronicle');
      await pin(first, 'Arrival');
      await openTags(first);
      await editTag(first, 'Harbour', () =>
        first.getByTestId('tag-name-input').fill('Haven')
      );

      await expect(eventNamed(second, 'Coronation')).toBeVisible();
      await expect(eventNamed(second, 'Fair')).toHaveCount(0);
      await addEvent(second, 'Siege', 1203);
      await pin(second, 'Storm');
      await openTags(second);
      const colour = second.getByTestId('tag-color-option-3');
      let chosen = '';
      await editTag(second, 'Harbour', async () => {
        chosen = await colour.evaluate(el => el.style.backgroundColor);
        await colour.click();
      });
      // The dialog closes a moment before the page has the change.
      const chip = tagRow(second, 'Harbour').locator('.tag-chip');
      await expect(chip).toHaveCSS('background-color', chosen);
      firstSync.release();
      secondSync.release();

      const showsBoth = async (page: Page) => {
        await expect(tagRow(page, 'Haven').locator('.tag-chip')).toHaveCSS(
          'background-color',
          chosen
        );
        await expect(tagRow(page, 'Harbour')).toHaveCount(0);
        await expect(page.getByTestId('pinned-Arrival')).toBeVisible();
        await expect(page.getByTestId('pinned-Storm')).toBeVisible();
        await page.getByTestId('element-Chronicle').click();
        for (const title of ['Coronation', 'Siege', 'Fair']) {
          await expect(eventNamed(page, title)).toBeVisible();
        }
      };
      await showsBoth(first);
      await showsBoth(second);

      // And from what was stored, not just what was on screen.
      await openTags(second);
      await second.reload();
      await showsBoth(second);
    } finally {
      await context.close();
    }
  });
});
