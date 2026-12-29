/**
 * Visual novel designer - Local E2E Tests
 *
 * Reads the demo novel in the designer, publishes it, and plays the published
 * file by itself; then writes a small branching story from scratch.
 */
import { type Page } from '@playwright/test';

import { createProjectWithTwoSteps } from '../common/test-helpers';
import { expect, test } from './fixtures';

/** Turn pages until the reader has to choose. */
async function readToChoices(page: Page): Promise<void> {
  await expect(async () => {
    const menu = page.getByTestId('novel-menu');
    if (!(await menu.isVisible())) await page.keyboard.press('ArrowRight');
    await expect(menu).toBeVisible({ timeout: 100 });
  }).toPass();
}

test.describe('Visual novel designer', () => {
  test('shows, plays and publishes the demo', async ({
    localPage: page,
    context,
  }, testInfo) => {
    await createProjectWithTwoSteps(
      page,
      'The Dragon',
      'the-dragon',
      undefined,
      'visual-novel-demo'
    );
    await page.getByTestId('element-The Dragon Would Like a Word').click();
    await expect(page.getByTestId('novel-map')).toBeVisible();
    await expect(page.getByTestId('novel-lane')).toHaveCount(3);
    await expect(page.getByTestId('novel-ending')).toHaveCount(6);
    await expect(page.getByTestId('novel-issues-toggle')).toBeHidden();

    // A passage's play button starts the story there.
    const passage = page.locator('[data-id="chapter-2#wall"]');
    await passage.getByTestId('novel-card-play').click();
    await readToChoices(page);
    await page
      .getByTestId('novel-choice')
      .filter({ hasText: 'all in danger' })
      .click();
    await expect(page.getByTestId('novel-live-state')).toContainText(
      /Brannoch’s patience\s*4/
    );

    // The demo comes with a plan, and every file it makes is kept.
    await page.goto(
      new URL(page.url()).pathname.split('/').slice(0, 3).join('/') +
        '/publish-plans'
    );
    await page
      .getByTestId('publish-plan-card')
      .getByRole('button')
      .first()
      .click();
    await page.getByTestId('nav-publish').click();
    await page.getByTestId('generate-button').click();
    const downloading = page.waitForEvent('download');
    await page.getByTestId('download-button').click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(
      'the-dragon-would-like-a-word.html'
    );
    const file = testInfo.outputPath('the-dragon-would-like-a-word.html');
    await download.saveAs(file);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('published-item')).toHaveCount(1);

    // The file has to work from a disk, with nothing around it.
    const reader = await context.newPage();
    const requests: string[] = [];
    reader.on('request', request => {
      if (/^https?:/.test(request.url())) requests.push(request.url());
    });
    await reader.goto(`file://${file}`);
    await reader.getByTestId('novel-start').click();
    await reader.getByTestId('novel-answer').fill('Sam');
    await reader.getByTestId('novel-begin').click();
    await readToChoices(reader);
    await expect(reader.getByTestId('novel-line')).toContainText(
      'about a sign'
    );
    await reader.getByTestId('novel-log').click();
    await expect(reader.getByTestId('novel-panel')).toContainText(
      'Stay behind me, Sam.'
    );
    // It remembers where the reader was.
    await reader.reload();
    await reader.getByTestId('novel-continue').click();
    await expect(reader.getByTestId('novel-choice')).toHaveCount(2);
    expect(requests).toEqual([]);
  });

  test('opens a passage of a chapter from the map', async ({
    localPage: page,
  }) => {
    await createProjectWithTwoSteps(
      page,
      'The Dragon',
      'the-dragon-map',
      undefined,
      'visual-novel-demo'
    );
    await page.getByTestId('element-The Dragon Would Like a Word').click();
    await page
      .locator('[data-id="chapter-2#pack"]')
      .getByTestId('novel-card-open')
      .click();
    await expect(
      page.locator('.story-passage', { hasText: 'Pack for the castle' })
    ).toBeInViewport();
  });

  test('writes a story with a choice from scratch', async ({
    localPage: page,
  }) => {
    await createProjectWithTwoSteps(page, 'Fork', 'fork', undefined, 'empty');
    await page.getByTestId('create-new-element').click();
    await page.getByTestId('element-type-visual_novel').click();
    await page.getByTestId('element-name-input').fill('The Fork');
    await page.getByTestId('create-element-button').click();

    await page.getByTestId('novel-first-chapter').click();
    const editor = page.locator('.ProseMirror');
    await editor.click();
    await page.keyboard.type('Guide: Left or right?');
    await page.getByTestId('conversation-add-choice').click();
    await page.keyboard.type('Left');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Right');
    await expect(page.locator('.story-choice')).toHaveCount(2);

    // Make "Right" lead to a passage of its own.
    await page
      .locator('.story-choice', { hasText: 'Right' })
      .getByTestId('story-chip-target')
      .click();
    await page.getByTestId('story-new-passage').click();
    await expect(page.locator('.story-passage')).toHaveCount(1);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('It is dark in here.');

    await page.getByTestId('element-The Fork').click();
    await expect(page.getByTestId('novel-card')).toHaveCount(2);
    await page.getByTestId('novel-view-play').click();
    await page.getByTestId('novel-start').click();
    await readToChoices(page);
    await page.getByTestId('novel-choice').nth(1).click();
    await expect(page.getByTestId('novel-line')).toContainText('dark in here');
  });
});
