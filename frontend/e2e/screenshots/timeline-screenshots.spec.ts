/**
 * Timeline Tab Screenshot Tests
 *
 * Captures screenshots demonstrating the Timeline element type in both
 * light and dark mode. Each color scheme runs the (expensive) timeline
 * setup once and captures the canvas overview + toolbar via test.step.
 */

import { type Page } from '@playwright/test';
import { join } from 'path';

import { dismissToastIfPresent } from '../common/test-helpers';
import { expect, test } from './fixtures';
import {
  captureElementScreenshot,
  ensureDirectory,
  getScreenshotsDir,
} from './screenshot-helpers';

test.describe('Timeline Tab Screenshots', () => {
  const screenshotsDir = getScreenshotsDir();

  test.beforeAll(async () => {
    await ensureDirectory(screenshotsDir);
  });

  /**
   * Helper: set up a project with a populated timeline in local mode.
   */
  async function setupTimeline(page: Page): Promise<void> {
    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');

    // Create a project
    const createButton = page.getByTestId('create-first-project-button');
    await createButton.waitFor();
    await createButton.click();

    const nextButton = page.getByTestId('next-button');
    await nextButton.waitFor();
    await nextButton.click();

    const titleInput = page.getByTestId('project-title-input');
    await titleInput.waitFor();
    await titleInput.fill('Chronicle Saga');

    const slugInput = page.getByTestId('project-slug-input');
    await slugInput.fill('chronicle-saga');

    await page.getByTestId('create-project-button').click();

    await page.waitForURL(/chronicle-saga/);
    await page.waitForLoadState('domcontentloaded');

    await dismissToastIfPresent(page);

    // Create a timeline element
    await page.getByTestId('create-new-element').click();
    await page.getByTestId('element-type-timeline').click();

    const nameInput = page.getByTestId('element-name-input');
    await nameInput.waitFor({ state: 'visible' });
    await nameInput.fill('Main Timeline');

    await page.getByTestId('create-element-button').click();

    // A new timeline first asks for its calendar.
    await page.getByTestId('timeline-setup-system-gregorian').check();
    await page.getByTestId('timeline-setup-commit').click();

    await page.waitForSelector('[data-testid="timeline-canvas"]', {
      state: 'visible',
    });

    const addEventBtn = page.getByTestId('timeline-add-event');
    await expect(addEventBtn).toBeEnabled();

    // Rename the default track via the in-app rename dialog.
    await page
      .locator('[data-testid^="timeline-track-label-"]')
      .first()
      .click();
    const renameInput = page.getByTestId('rename-input');
    await expect(renameInput).toBeVisible();
    await renameInput.fill('Main story');
    await page.getByTestId('rename-confirm-button').click();
    await expect(renameInput).toBeHidden();

    // Add a couple more tracks so the tracks pane looks populated.
    for (const name of ['Villains', 'World events']) {
      await page.getByTestId('timeline-add-track').click();
      const input = page.getByTestId('rename-input');
      await expect(input).toBeVisible();
      await input.fill(name);
      await page.getByTestId('rename-confirm-button').click();
      await expect(input).toBeHidden();
    }

    const fillDate = async (prefix: string, date: string) => {
      const [year, month, day] = date.split('-').map(Number);
      await page.getByTestId(`${prefix}-unit-0`).fill(String(year));
      await page.getByTestId(`${prefix}-unit-1`).fill(String(month));
      await page.getByTestId(`${prefix}-unit-2`).fill(String(day));
    };

    const events: {
      title: string;
      start: string;
      end?: string;
      trackIdx: number;
    }[] = [
      { title: 'Founding of the realm', start: '2020-03-01', trackIdx: 2 },
      { title: 'A comet is seen', start: '2022-11-05', trackIdx: 2 },
      {
        title: 'The great war',
        start: '2021-06-15',
        end: '2023-06-20',
        trackIdx: 1,
      },
      { title: 'The usurper is crowned', start: '2023-10-02', trackIdx: 1 },
      {
        title: 'Childhood',
        start: '2020-08-01',
        end: '2022-04-30',
        trackIdx: 0,
      },
      { title: 'Hero departs homeland', start: '2024-01-10', trackIdx: 0 },
      { title: 'The oath', start: '2024-05-10', trackIdx: 0 },
    ];

    for (const ev of events) {
      await page.getByTestId('timeline-add-event').click();
      const titleInput = page.getByTestId('timeline-event-title');
      await titleInput.waitFor({ state: 'visible' });
      await expect(titleInput).toBeFocused();
      await titleInput.fill(ev.title);
      await expect(titleInput).toHaveValue(ev.title);

      // Select the target track
      await page.getByTestId('timeline-event-track').click();
      await page
        .locator('[data-testid^="timeline-track-option-"]')
        .nth(ev.trackIdx)
        .click();

      await fillDate('timeline-event-start', ev.start);
      if (ev.end) {
        await page
          .getByTestId('timeline-event-ranged')
          .locator('input')
          .check();
        await fillDate('timeline-event-end', ev.end);
      }

      const save = page.getByTestId('timeline-event-save');
      await expect(save).toBeEnabled();
      await save.click();

      // Wait for dialog to close so the next iteration picks up a fresh one.
      await titleInput.waitFor({ state: 'detached' });
    }

    // Two eras, one after the other.
    const eras = [
      {
        name: 'Age of Founding',
        start: '2020-01-01',
        end: '2021-05-30',
        color: 7,
      },
      {
        name: 'Age of Heroes',
        start: '2021-06-01',
        end: '2025-06-30',
        color: 4,
      },
    ];
    for (const era of eras) {
      await page.getByTestId('timeline-add-era').click();
      const eraName = page.getByTestId('timeline-era-name');
      await expect(eraName).toBeFocused();
      await eraName.fill(era.name);
      await expect(eraName).toHaveValue(era.name);
      await fillDate('timeline-era-start', era.start);
      await fillDate('timeline-era-end', era.end);
      await page.getByTestId(`timeline-color-${era.color}`).click();
      await page.getByTestId('timeline-era-save').click();
      await eraName.waitFor({ state: 'detached' });
    }

    // Fit so the composition is framed nicely.
    await page.getByTestId('timeline-fit').click();
    await page.mouse.move(0, 0);
    await expect(
      page.locator('[data-testid^="timeline-era-header-chip-"]')
    ).toHaveCount(2);
  }

  test('timeline screenshots — light mode', async ({ offlinePage: page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await setupTimeline(page);

    await test.step('canvas overview', async () => {
      const canvas = page.getByTestId('timeline-canvas');
      await captureElementScreenshot(
        page,
        [canvas],
        join(screenshotsDir, 'timeline-tab-overview-light.png'),
        0
      );
    });

    await test.step('toolbar', async () => {
      const toolbar = page.getByTestId('timeline-toolbar');
      await captureElementScreenshot(
        page,
        [toolbar],
        join(screenshotsDir, 'timeline-tab-toolbar-light.png'),
        8
      );
    });
  });

  test('timeline screenshots — dark mode', async ({ offlinePage: page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await setupTimeline(page);

    await test.step('canvas overview', async () => {
      const canvas = page.getByTestId('timeline-canvas');
      await captureElementScreenshot(
        page,
        [canvas],
        join(screenshotsDir, 'timeline-tab-overview-dark.png'),
        0
      );
    });

    await test.step('toolbar', async () => {
      const toolbar = page.getByTestId('timeline-toolbar');
      await captureElementScreenshot(
        page,
        [toolbar],
        join(screenshotsDir, 'timeline-tab-toolbar-dark.png'),
        8
      );
    });
  });
});
