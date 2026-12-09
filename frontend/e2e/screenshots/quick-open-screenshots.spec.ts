/**
 * Quick Open Screenshot Tests
 *
 * Captures screenshots demonstrating the Quick Open feature in both light
 * and dark mode using a single shared project per mode (was 4 separate
 * project setups). Each artifact path is preserved.
 */

import { type Page } from '@playwright/test';
import { join } from 'path';

import {
  createProjectWithTwoSteps,
  pressShortcut,
} from '../common/test-helpers';
import { expect, test } from './fixtures';
import {
  captureElementScreenshot,
  ensureDirectory,
  getScreenshotsDir,
} from './screenshot-helpers';

const DESKTOP_VIEWPORT = { width: 1280, height: 800 } as const;

async function setupProjectWithDocuments(
  page: Page,
  projectSlug: string,
  projectTitle: string
): Promise<void> {
  await page.goto('/');

  await page.waitForSelector('[data-testid="empty-state"]', {
    state: 'visible',
  });

  // Worldbuilding (Empty) starts with only a README, so the "Chapter"
  // search below matches just the three chapters created here.
  await createProjectWithTwoSteps(
    page,
    projectTitle,
    projectSlug,
    undefined,
    'worldbuilding-empty'
  );
  await page.waitForURL(new RegExp(`/demouser/${projectSlug}`));

  await page.waitForSelector('[data-testid="project-tree"]', {
    state: 'visible',
  });

  const documentNames = [
    'Chapter One - The Beginning',
    'Chapter Two - The Journey',
    'Chapter Three - The Conflict',
    'Notes and Ideas',
  ];

  for (const name of documentNames) {
    const newDocButton = page.getByTestId('create-new-element');
    await newDocButton.click();

    await page.getByTestId('element-type-item').click();

    const dialogInput = page.getByTestId('element-name-input');
    await dialogInput.waitFor({ state: 'visible' });
    await dialogInput.fill(name);
    await page.getByTestId('create-element-button').click();
    await page.locator('mat-dialog-container').waitFor({ state: 'hidden' });
  }
}

async function openQuickOpen(page: Page): Promise<void> {
  await pressShortcut(page, 'p');
  await page.waitForSelector('[data-testid="quick-open-dialog"]', {
    state: 'visible',
  });
  // Wait until the results have populated before capturing screenshots.
  await expect(page.getByTestId('quick-open-result-0')).toBeVisible();
}

test.describe('Quick Open Screenshots', () => {
  const screenshotsDir = getScreenshotsDir();

  test.beforeAll(async () => {
    await ensureDirectory(screenshotsDir);
  });

  test('Quick Open screenshots — light mode', async ({ offlinePage: page }) => {
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await setupProjectWithDocuments(page, 'quick-open-demo-light', 'My Novel');
    await expect(page.locator('[data-testid="project-tree"]')).toBeVisible();

    await test.step('dialog with recent files', async () => {
      await openQuickOpen(page);
      await captureElementScreenshot(
        page,
        [page.locator('[data-testid="quick-open-dialog"]')],
        join(screenshotsDir, 'quick-open-dialog-light.png'),
        16
      );
    });

    await test.step('dialog filtered by search query', async () => {
      // Dialog is still open from previous step.
      await page.getByTestId('quick-open-search').fill('chapter');
      // Exactly the three "Chapter …" documents match the query.
      await expect(
        page.locator('[data-testid^="quick-open-result-"]')
      ).toHaveCount(3);
      await captureElementScreenshot(
        page,
        [page.locator('[data-testid="quick-open-dialog"]')],
        join(screenshotsDir, 'quick-open-search-light.png'),
        16
      );
      await page.keyboard.press('Escape');
    });
  });

  test('Quick Open screenshots — dark mode', async ({ offlinePage: page }) => {
    await page.setViewportSize(DESKTOP_VIEWPORT);
    await page.emulateMedia({ colorScheme: 'dark' });
    await setupProjectWithDocuments(page, 'quick-open-demo-dark', 'My Novel');
    await expect(page.locator('[data-testid="project-tree"]')).toBeVisible();

    await test.step('dialog with recent files', async () => {
      await openQuickOpen(page);
      await captureElementScreenshot(
        page,
        [page.locator('[data-testid="quick-open-dialog"]')],
        join(screenshotsDir, 'quick-open-dialog-dark.png'),
        16
      );
    });

    await test.step('dialog filtered by search query', async () => {
      await page.getByTestId('quick-open-search').fill('chapter');
      // Exactly the three "Chapter …" documents match the query.
      await expect(
        page.locator('[data-testid^="quick-open-result-"]')
      ).toHaveCount(3);
      await captureElementScreenshot(
        page,
        [page.locator('[data-testid="quick-open-dialog"]')],
        join(screenshotsDir, 'quick-open-search-dark.png'),
        16
      );
      await page.keyboard.press('Escape');
    });
  });
});
