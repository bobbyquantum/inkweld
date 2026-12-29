/**
 * Prose and canvas tabs of worldbuilding elements - Local Mode
 *
 * A template's tabs hold fields, a document to write in, or a canvas. This
 * spec adds one of each to the Character template, and checks that every
 * character gets contents of its own in both, that they last through a reload,
 * that they are published, and that they open one at a time on a narrow screen.
 */
import { readFile } from 'node:fs/promises';

import { type Page } from '@playwright/test';

import {
  addTemplateContentTab,
  countIndexedDBUpdates,
  openCharacterTemplate,
  openProjectFromGrid,
  waitForIndexedDBStable,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

const PROSE_TAB = 'Backstory';
const CANVAS_TAB = 'Family tree';
const FIRST = 'Thornfolk';
const SECOND = 'Moonshadow Fox';
const FIRST_TEXT = 'Born under a broken bell.';
const SECOND_TEXT = 'Nobody saw her arrive.';

async function createCharacter(page: Page, name: string): Promise<void> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-character-v1').click();
  await page.getByTestId('element-name-input').fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(page.locator('mat-dialog-container')).toBeHidden();
  await expect(page.getByTestId(`element-${name}`)).toBeVisible();
}

async function openCharacter(page: Page, name: string): Promise<void> {
  await page.getByTestId(`element-${name}`).click();
  await expect(page.getByTestId('worldbuilding-editor')).toBeVisible();
  await expect(page.getByTestId('nav-basic')).toBeVisible();
}

const prose = (page: Page) =>
  page.getByTestId('prose-tab-editor').locator('.ProseMirror');

test.describe('Prose and canvas tabs', () => {
  test('should give each element its own document and canvas', async ({
    localPageWithProject: page,
  }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1600, height: 900 });
    await openProjectFromGrid(page);
    await expect(page).toHaveURL(/\/.+\/.+/);

    let proseKey = '';
    let canvasKey = '';

    await test.step('add a prose and a canvas tab to the template', async () => {
      await openCharacterTemplate(page);
      await page.getByTestId('nav-basic').click();
      // A tab that has fields keeps them.
      await expect(page.getByTestId('tab-type-locked-hint')).toBeVisible();

      proseKey = await addTemplateContentTab(page, PROSE_TAB, 'prose');
      canvasKey = await addTemplateContentTab(page, CANVAS_TAB, 'canvas');
      await page.getByTestId('toolbar-home-button').click();
    });

    await test.step('write in the first element', async () => {
      await createCharacter(page, FIRST);
      await createCharacter(page, SECOND);
      await openCharacter(page, FIRST);
      await page.getByTestId(`nav-${proseKey}`).click();
      await expect(prose(page)).toBeVisible();
      await prose(page).click();
      await page.keyboard.type(FIRST_TEXT);
      await expect(prose(page)).toContainText(FIRST_TEXT);

      // What belongs to the whole element is not repeated in its tab.
      await expect(page.getByTestId('toolbar-zen-mode')).toHaveCount(0);
      await expect(page.getByTestId('toolbar-snapshots')).toHaveCount(1);
    });

    await test.step('change its canvas', async () => {
      await page.getByTestId(`nav-${canvasKey}`).click();
      await expect(page.getByTestId('canvas-tab-editor')).toBeVisible();
      await expect(prose(page)).toHaveCount(0);
      await expect(page.getByTestId('canvas-breadcrumbs')).toHaveCount(0);
      await expect(page.getByTestId('layer-item')).toHaveCount(1);
      await page.getByTestId('add-layer-button').click();
      await expect(page.getByTestId('layer-item')).toHaveCount(2);

      await page.getByTestId('draw-tool').click();
      const area = await page.getByTestId('canvas-stage').boundingBox();
      if (!area) throw new Error('The canvas is not laid out');
      await page.mouse.move(area.x + 100, area.y + 100);
      await page.mouse.down();
      await page.mouse.move(area.x + 300, area.y + 250, { steps: 10 });
      await page.mouse.up();
      await expect(page.getByTestId('object-item')).toHaveCount(1);
    });

    await test.step('another element starts with empty ones', async () => {
      await openCharacter(page, SECOND);
      await page.getByTestId(`nav-${canvasKey}`).click();
      await expect(page.getByTestId('layer-item')).toHaveCount(1);
      await page.getByTestId(`nav-${proseKey}`).click();
      await expect(prose(page)).toBeVisible();
      await expect(prose(page)).not.toContainText(FIRST_TEXT);
      await prose(page).click();
      await page.keyboard.type(SECOND_TEXT);
      await expect(prose(page)).toContainText(SECOND_TEXT);
    });

    await test.step('another window shows what is being written', async () => {
      const other = await page.context().newPage();
      await other.goto(page.url());
      await other.getByTestId(`nav-${proseKey}`).click();
      await expect(prose(other)).toHaveText(SECOND_TEXT);

      await page.keyboard.type(' Or');
      await expect(prose(other)).toHaveText(`${SECOND_TEXT} Or`);
      await prose(other).click();
      await other.keyboard.press('End');
      for (let i = 0; i < 3; i++) await other.keyboard.press('Backspace');
      await expect(prose(page)).toHaveText(SECOND_TEXT);
      await other.close();
    });

    await test.step('both are there after a reload', async () => {
      // Each key pressed is stored on its own, and a reload drops the rest.
      const [, username, slug, , elementId] = new URL(
        page.url()
      ).pathname.split('/');
      const db = `local:worldbuilding:${username}:${slug}:${elementId}`;
      await expect
        .poll(() => countIndexedDBUpdates(page, db))
        .toBeGreaterThan(0);
      await waitForIndexedDBStable(page, db);
      await page.reload();
      await openCharacter(page, FIRST);
      await page.getByTestId(`nav-${proseKey}`).click();
      await expect(prose(page)).toHaveText(FIRST_TEXT);
      await page.getByTestId(`nav-${canvasKey}`).click();
      await expect(page.getByTestId('layer-item')).toHaveCount(2);

      await openCharacter(page, SECOND);
      await page.getByTestId(`nav-${proseKey}`).click();
      await expect(prose(page)).toHaveText(SECOND_TEXT);
    });

    await test.step('a snapshot of the element brings its prose back', async () => {
      await page.getByTestId('toolbar-snapshots').click();
      await page.getByTestId('create-snapshot-btn').click();
      await page.getByTestId('create-snapshot-submit-btn').click();
      await expect(page.getByTestId('snapshot-name-input')).toBeHidden();
      await page.getByTestId('close-snapshots-dialog').click();
      await expect(page.getByTestId('close-snapshots-dialog')).toBeHidden();

      await prose(page).click();
      await page.keyboard.press('End');
      await page.keyboard.type(' Or did they?');
      await expect(prose(page)).toHaveText(`${SECOND_TEXT} Or did they?`);

      await page.getByTestId('toolbar-snapshots').click();
      await page.locator('[data-testid^="snapshot-menu-"]').click();
      await page.locator('[data-testid^="restore-snapshot-"]').click();
      await page.getByTestId('confirm-restore-btn').click();
      // In the editor that is open, without reopening the tab.
      await expect(prose(page)).toHaveText(SECOND_TEXT);
    });

    await test.step('both are published', async () => {
      const [, username, slug] = new URL(page.url()).pathname.split('/');
      await page.goto(`/${username}/${slug}/publish-plans`);
      await page.getByTestId('create-publish-plan-button').click();
      await page.getByTestId('format-select').click();
      await page.getByTestId('format-option-HTML').click();
      await page.getByTestId('nav-contents').click();
      await page.getByTestId('add-everything-button').click();
      await expect(page.getByTestId('content-item-0')).toBeVisible();
      await page.getByTestId('nav-publish').click();
      await page.getByTestId('generate-button').click();
      const downloading = page.waitForEvent('download');
      await page.getByTestId('download-button').click();
      const html = await readFile(await (await downloading).path(), 'utf8');

      expect(html).toContain(FIRST_TEXT);
      expect(html).toContain(SECOND_TEXT);
      expect(html).toContain(PROSE_TAB);
      // Only the canvas that was drawn on has a picture.
      expect(html.match(/data:image\/png/g)).toHaveLength(1);
      await page.getByTestId('done-button').click();
      await openCharacter(page, SECOND);
    });

    await test.step('one opens at a time on a phone', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      const prosePanel = page.getByTestId(`accordion-${proseKey}`);
      const canvasPanel = page.getByTestId(`accordion-${canvasKey}`);
      await expect(prosePanel).toBeVisible();
      await expect(prose(page)).toHaveCount(0);

      await prosePanel.locator('mat-expansion-panel-header').click();
      await expect(prose(page)).toHaveText(SECOND_TEXT);
      await expect(prose(page)).toBeInViewport();

      // The end of a text that is longer than the screen can be scrolled to.
      await prose(page).click();
      for (let line = 1; line <= 40; line++) {
        await page.keyboard.press('Enter');
        await page.keyboard.insertText(`Line ${line}`);
      }
      await prose(page).blur();
      await prose(page).hover({ position: { x: 20, y: 20 } });
      await page.mouse.wheel(0, 5000);
      const lastLine = prose(page).locator('p').last();
      await expect
        .poll(() =>
          lastLine.evaluate(el => {
            const { left, top, bottom } = el.getBoundingClientRect();
            const shown = (y: number) =>
              el.contains(document.elementFromPoint(left + 5, y));
            return shown(top + 2) && shown(bottom - 2);
          })
        )
        .toBe(true);

      await canvasPanel.locator('mat-expansion-panel-header').click();
      await expect(page.getByTestId('canvas-tab-editor')).toBeVisible();
      await expect(prose(page)).toHaveCount(0);
    });
  });
});
