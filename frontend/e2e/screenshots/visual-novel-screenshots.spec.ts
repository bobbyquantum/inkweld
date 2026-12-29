/**
 * Visual Novel Screenshot Tests
 *
 * The story map, the look, a chapter in the editor and the player, taken from the demo
 * project in both color schemes.
 */
import { type Page } from '@playwright/test';
import { join } from 'path';

import {
  createProjectWithTwoSteps,
  dismissToastIfPresent,
} from '../common/test-helpers';
import { expect, test } from './fixtures';
import { ensureDirectory, getScreenshotsDir } from './screenshot-helpers';

test.describe('Visual Novel Screenshots', () => {
  const screenshotsDir = getScreenshotsDir();

  test.beforeAll(async () => {
    await ensureDirectory(screenshotsDir);
  });

  async function capture(page: Page, scheme: 'light' | 'dark'): Promise<void> {
    const shoot = (name: string) =>
      page.screenshot({
        path: join(screenshotsDir, `visual-novel-${name}-${scheme}.png`),
      });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/');
    await createProjectWithTwoSteps(
      page,
      'The Dragon',
      'the-dragon',
      undefined,
      'visual-novel-demo'
    );
    await dismissToastIfPresent(page);

    await test.step('map', async () => {
      await page.getByTestId('element-The Dragon Would Like a Word').click();
      await expect(page.getByTestId('novel-lane')).toHaveCount(3);
      await shoot('map');
    });

    await test.step('look', async () => {
      await page.getByTestId('novel-view-look').click();
      await expect(page.getByTestId('novel-start')).toBeVisible();
      await page.waitForFunction(() => document.fonts.status === 'loaded');
      await shoot('look');
      await page.getByTestId('novel-view-map').click();
    });

    await test.step('play', async () => {
      await page
        .getByTestId('novel-card')
        .filter({ hasText: 'The complaint' })
        .getByTestId('novel-card-play')
        .click();
      const menu = page.getByTestId('novel-menu');
      await expect(async () => {
        if (!(await menu.isVisible())) await page.keyboard.press('ArrowRight');
        await expect(menu).toBeVisible({ timeout: 100 });
      }).toPass();
      await shoot('play');
    });

    await test.step('editor', async () => {
      await page.getByTestId('novel-view-map').click();
      await page
        .locator('[data-id="chapter-2#questions"]')
        .getByTestId('novel-card-open')
        .click();
      await expect(
        page.locator('.story-choice', {
          hasText: 'What did you want a word about?',
        })
      ).toBeInViewport();
      await shoot('editor');
    });
  }

  test('visual novel - light mode', async ({ offlinePage: page }) => {
    await capture(page, 'light');
    await expect(page.locator('.story-passage').first()).toBeAttached();
  });

  test('visual novel - dark mode', async ({ offlinePage: page }) => {
    await capture(page, 'dark');
    await expect(page.locator('.story-passage').first()).toBeAttached();
  });
});
