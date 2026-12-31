import { expect, type Locator, type Page } from '@playwright/test';

import { openProjectFromGrid } from './test-helpers';

/**
 * What is done on a device in the tests with two of them. Each device is a
 * browser with storage of its own.
 */

/** The title of the project that both devices have. */
export const TITLE = 'Two Devices';

/** The text of "Arrival", the chapter that both have. */
export const ARRIVAL = 'The ferry comes in at dawn.';

/** Written at the end of "Arrival" without a connection. */
export const ON_THE_TRAIN = ' Written on the train.';

/** The text of "Prologue", with which another project begins. */
export const PROLOGUE = 'This is quite another book.';

/** The open chapter. */
export const chapter = (page: Page): Locator =>
  page.getByTestId('document-editor');

/** The button of a project on the bookshelf, which has the card in it. */
export const card = (page: Page, title: string): Locator =>
  page.getByTestId('project-card').filter({ hasText: title }).first();

/** Makes a chapter, which opens, and writes into it. */
export async function writeChapter(
  page: Page,
  name: string,
  text: string
): Promise<void> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-item').click();
  await page.getByTestId('element-name-input').fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(
    page.getByTestId('document-breadcrumbs').locator('nav')
  ).toContainText(name);
  await writeAtEnd(page, text);
}

/** Writes at the end of the open chapter. */
export async function writeAtEnd(page: Page, text: string): Promise<void> {
  const prose = chapter(page).locator('.ProseMirror');
  await prose.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText(text);
  await expect(prose).toContainText(text);
}

/** Opens a project of the bookshelf that this device hasn't downloaded yet. */
export async function downloadFromGrid(
  page: Page,
  title: string
): Promise<void> {
  // The first press downloads the project to this device.
  await openProjectFromGrid(page, card(page, title));
  const begin = page.getByTestId('cover-open-begin');
  await expect(begin).toHaveText('Begin');
  await begin.click();
}

/** Opens the settings of a project where its address is changed. */
export async function openDangerZone(
  page: Page,
  address: string
): Promise<void> {
  await page.goto(`/${address}/settings`);
  await page.getByTestId('nav-danger').click();
}

/** Deletes a project in its settings. */
export async function deleteProject(
  page: Page,
  address: string
): Promise<void> {
  await openDangerZone(page, address);
  await page.getByTestId('delete-project-button').click();
  const [, slug] = address.split('/');
  await page.getByTestId('confirm-dialog-input').fill(slug);
  await page.getByTestId('confirm-delete-button').click();
  await page.waitForURL(({ pathname }) => pathname === '/');
}

/** The project that both had was deleted, and is gone from this device too. */
export async function expectRemoved(page: Page, slug: string): Promise<void> {
  await expect(page.locator('mat-snack-bar-container')).toContainText(
    `"${TITLE}" was deleted on another device`
  );
  await expect(card(page, TITLE)).toHaveCount(0);
  await expect(page.getByTestId('left-copy')).toHaveCount(0);
  // The message comes before the content goes
  await expect
    .poll(() =>
      page.evaluate(
        async part =>
          (await indexedDB.databases()).filter(({ name }) =>
            name?.includes(part)
          ).length,
        `:${slug}:`
      )
    )
    .toBe(0);
}

/**
 * This device had written something in the old project when another one got its
 * address. Makes a project of its own of the old copy, and opens it. Returns its
 * title.
 */
export async function keepOlderCopy(page: Page): Promise<string> {
  const left = page.getByTestId('left-copy');
  await expect(left).toContainText(`This device has an older "${TITLE}"`);
  await left.getByTestId('left-copy-keep').click();
  await expect(left).toHaveCount(0);

  const title = `${TITLE} (older copy)`;
  await openProjectFromGrid(page, card(page, title));
  await page.getByTestId('element-Arrival').click();
  await expect(chapter(page)).toContainText(ON_THE_TRAIN);
  return title;
}
