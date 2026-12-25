/**
 * Date Field Picker - Local E2E Tests
 *
 * Picks element dates from the calendar and from the project's timeline,
 * using the worldbuilding demo: its characters have a date of birth and it
 * ships with a calendar and a timeline.
 */

import { type Page } from '@playwright/test';

import {
  createProjectWithTwoSteps,
  expandTreeFolder,
  waitForIndexedDBPersisted,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

const FIELD = 'background.dateOfBirth';

async function openBirthDate(page: Page, slug: string): Promise<void> {
  await createProjectWithTwoSteps(
    page,
    'Date Picker Test',
    slug,
    undefined,
    'worldbuilding-demo'
  );
  await expandTreeFolder(page, 'Characters');
  await page.getByTestId('element-Elara Nightwhisper').click();
  await page.getByTestId('nav-background').click();
  await expect(page.getByTestId(`field-input-${FIELD}`)).toHaveValue(
    '1198-5-12'
  );
  await expect(page.getByTestId(`field-date-${FIELD}`)).toHaveText(
    'C1198 M5 N12'
  );
}

test.describe('Date field picker', () => {
  test('picks a date from the calendar and keeps it', async ({
    localPage: page,
  }) => {
    await openBirthDate(page, 'date-picker-calendar');
    const input = page.getByTestId(`field-input-${FIELD}`);

    await page.getByTestId(`field-date-pick-${FIELD}`).click();
    await expect(page.getByTestId('date-calendar-value-12')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await page.getByTestId('date-calendar-crumb-0').click();
    await page.getByTestId('date-calendar-value-1195').click();
    await page.getByTestId('date-calendar-value-9').click();
    await page.getByTestId('date-calendar-value-3').click();

    await expect(page.getByTestId('date-picker-panel')).toHaveCount(0);
    await expect(input).toHaveValue('1195-9-3');
    await expect(page.getByTestId(`field-date-${FIELD}`)).toHaveText(
      'C1195 M9 N3'
    );

    // Nothing on screen says when an edit is saved.
    const elementId = page.url().split('/').at(-1);
    await waitForIndexedDBPersisted(
      page,
      `local:worldbuilding:testuser:date-picker-calendar:${elementId}`,
      ['1195-9-3']
    );
    await page.getByTestId('element-Theron Blackwood').click();
    await page.getByTestId('element-Elara Nightwhisper').click();
    await page.getByTestId('nav-background').click();
    await expect(input).toHaveValue('1195-9-3');
    await page.reload();
    await page.getByTestId('nav-background').click();
    await expect(input).toHaveValue('1195-9-3');
  });

  test('picks a date from the timeline', async ({ localPage: page }) => {
    await openBirthDate(page, 'date-picker-timeline');
    const input = page.getByTestId(`field-input-${FIELD}`);

    await page.getByTestId(`field-date-pick-${FIELD}`).click();
    await page.getByTestId('date-picker-tab-timeline').click();
    await expect(page.getByTestId('date-timeline-marker')).toBeVisible();
    await page.getByTestId('date-timeline-event-ev-cloudspire').click();
    await expect(input).toHaveValue('1150-1-1');

    // Anywhere on the timeline works too, and says what it will pick.
    const area = page.getByTestId('date-timeline-area');
    const box = (await area.boundingBox())!;
    const position = { x: box.width / 2, y: box.height - 4 };
    await area.hover({ position });
    const readout = await page.getByTestId('date-timeline-readout').innerText();
    await area.click({ position });
    await expect(page.getByTestId('date-picker-summary')).toHaveText(
      readout.trim()
    );
    await expect(input).not.toHaveValue('1150-1-1');

    // And from the keyboard: arrows move, Enter picks.
    const clicked = await input.inputValue();
    await expect(page.getByTestId('date-timeline-surface')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(input).not.toHaveValue(clicked);

    await page.getByTestId('date-picker-done').click();
    await expect(page.getByTestId('date-picker-panel')).toHaveCount(0);
  });
});
