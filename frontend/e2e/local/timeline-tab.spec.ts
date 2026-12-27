/**
 * Timeline Element E2E Tests - Local Mode
 *
 * Verifies that the Timeline element type works end-to-end:
 *   - Creating a timeline element opens the timeline tab
 *   - Toolbar, ruler, tracks and empty state render correctly
 *   - Events can be added, dragged, edited and deleted, and edits undone
 *   - Tracks can be added, renamed and hidden
 *   - Zoom controls respond
 *   - Events persist across page reloads
 *
 * Steps that need the same timeline share a test, through `test.step()`.
 */

import { type Page } from '@playwright/test';

import {
  DEMO_ASSETS,
  openProjectFromGrid,
  storeRealMediaInIndexedDB,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

// ─────────────────────────────────────────────────────────────────────────────
// Helper: create a timeline element and navigate into it
// ─────────────────────────────────────────────────────────────────────────────

async function createTimelineAndOpen(page: Page) {
  await openProjectFromGrid(page);
  await page.waitForURL(/\/.+\/.+/);

  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-timeline').click();

  const nameInput = page.getByTestId('element-name-input');
  await nameInput.waitFor({ state: 'visible' });
  await nameInput.fill('My Timeline');
  await page.getByTestId('create-element-button').click();

  await expect(page.getByTestId('element-My Timeline')).toBeVisible();

  // A new timeline first asks for its calendar. Built-in ones are added to
  // the project when used.
  await expect(page.getByTestId('timeline-setup')).toBeVisible();
  await page.getByTestId('timeline-setup-system-gregorian').check();
  await page.getByTestId('timeline-setup-commit').click();

  await expect(page.getByTestId('timeline-canvas')).toBeVisible();
}

/** Fill in the date boxes of an event or era dialog. */
async function fillDate(page: Page, prefix: string, date: string) {
  const [year, month, day] = date.split('-').map(part => String(Number(part)));
  await page.getByTestId(`${prefix}-unit-0`).fill(year);
  await page.getByTestId(`${prefix}-unit-1`).fill(month);
  await page.getByTestId(`${prefix}-unit-2`).fill(day);
}

async function addEvent(page: Page, title: string, date: string) {
  await page.getByTestId('timeline-add-event').click();
  const titleInput = page.getByTestId('timeline-event-title');
  // The dialog is ready for typing once it has moved focus to the title.
  await expect(titleInput).toBeFocused();
  await titleInput.fill(title);
  await expect(titleInput).toHaveValue(title);
  await fillDate(page, 'timeline-event-start', date);
  await page.getByTestId('timeline-event-save').click();
  await expect(titleInput).toHaveCount(0);
  await expect(eventNamed(page, title)).toBeVisible();
}

function eventNamed(page: Page, title: string) {
  return page.getByRole('button', { name: `${title}, ` });
}

async function visibleTickSignature(page: Page): Promise<string> {
  return page.getByTestId('tick-label').evaluateAll(labels =>
    labels
      .map(label => {
        const rect = label.getBoundingClientRect();
        return `${label.textContent?.trim() ?? ''}@${Math.round(rect.x)}`;
      })
      .join('|')
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Timeline Tab', () => {
  test('initial render: timeline tab, toolbar, ruler, tracks, empty state', async ({
    localPageWithProject: page,
  }) => {
    await createTimelineAndOpen(page);

    await test.step('navigates to timeline tab with toolbar, ruler and tracks', async () => {
      await expect(page).toHaveURL(/timeline\/.+/);
      await expect(page.getByTestId('timeline-toolbar')).toBeVisible();
      await expect(page.getByTestId('timeline-head')).toBeVisible();
      await expect(page.getByTestId('timeline-tracks-scroll')).toBeVisible();
      await expect(page.getByTestId('tick-label').first()).toBeVisible();
    });

    await test.step('shows empty-state hint when no events exist', async () => {
      await expect(page.getByTestId('timeline-empty')).toBeVisible();
    });
  });

  test('tracks: prompt for name, rename existing, populate dropdown in event dialog', async ({
    localPageWithProject: page,
  }) => {
    await createTimelineAndOpen(page);

    await test.step('add-track prompts for a name and renders the new label', async () => {
      await page.getByTestId('timeline-add-track').click();

      const input = page.getByTestId('rename-input');
      await expect(input).toBeVisible();
      // Wait for default value to populate before clearing.
      await expect(input).not.toHaveValue('');
      await input.clear();
      await input.fill('Villains');
      await expect(input).toHaveValue('Villains');
      await expect(page.getByTestId('rename-confirm-button')).toBeEnabled();
      await page.getByTestId('rename-confirm-button').click();
      await expect(page.getByTestId('rename-input')).toHaveCount(0);

      await expect(
        page.locator('[data-testid^="timeline-track-label-"]', {
          hasText: 'Villains',
        })
      ).toBeVisible();
    });

    await test.step('clicking an existing track label prompts to rename it', async () => {
      // Rename the default "Main track" → "Main story".
      const mainLabel = page
        .locator('[data-testid^="timeline-track-label-"]', {
          hasText: 'Main track',
        })
        .first();
      await mainLabel.click();

      const input = page.getByTestId('rename-input');
      await expect(input).toBeVisible();
      await expect(input).toHaveValue('Main track');
      await input.clear();
      await input.fill('Main story');
      await page.getByTestId('rename-confirm-button').click();
      await expect(page.getByTestId('rename-input')).toHaveCount(0);

      await expect(
        page.locator('[data-testid^="timeline-track-label-"]', {
          hasText: 'Main story',
        })
      ).toBeVisible();
    });

    await test.step('event dialog track dropdown contains custom tracks', async () => {
      await page.getByTestId('timeline-add-event').click();
      await page.getByTestId('timeline-event-track').click();

      const villainsOption = page
        .locator('[data-testid^="timeline-track-option-"]')
        .filter({ hasText: 'Villains' });
      await expect(villainsOption).toBeVisible();

      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('timeline-event-track')).toHaveCount(0);
    });

    await test.step('a hidden track folds away and can be shown again', async () => {
      await addEvent(page, 'Told', '2024-01-01');
      await page
        .locator('[data-testid^="timeline-track-menu-"]')
        .first()
        .click();
      await page.getByTestId('timeline-track-toggle').click();
      await expect(eventNamed(page, 'Told')).toHaveCount(0);
      await page.locator('[data-testid^="timeline-track-show-"]').click();
      await expect(eventNamed(page, 'Told')).toBeVisible();
    });
  });

  test('events: add via dialog, zoom changes ticks, persist across reload', async ({
    localPageWithProject: page,
  }) => {
    await createTimelineAndOpen(page);

    await test.step('add event via dialog renders pill and clears empty state', async () => {
      await addEvent(page, 'First event', '2024-01-01');
      await expect(page.getByTestId('timeline-empty')).toHaveCount(0);
    });

    await test.step('zoom-in changes the tick label set', async () => {
      const beforeTicks = await visibleTickSignature(page);

      await page.getByTestId('timeline-zoom-in').click();
      await page.getByTestId('timeline-zoom-in').click();

      await expect(async () => {
        await expect(page.getByTestId('tick-label').first()).toBeVisible();
        const afterTicks = await visibleTickSignature(page);
        expect(afterTicks).not.toBe(beforeTicks);
      }).toPass({ timeout: 5000 });
    });

    await test.step('focusing an event cannot scroll it off the ruler', async () => {
      const scrolled = await page
        .getByTestId('timeline-lanes')
        .evaluate(lanes => {
          lanes.scrollLeft = 50;
          return lanes.scrollLeft;
        });
      expect(scrolled).toBe(0);
    });

    await test.step('a colour that is not one still shows', async () => {
      const track = page.getByTestId('timeline-track');
      await track.evaluate(el =>
        el.style.setProperty('--item-color', 'purplish')
      );
      const dot = track.locator('.dot');
      await expect(dot).toHaveCSS('background-color', 'rgb(128, 128, 128)');
    });

    await test.step('a click on the background puts the keys to work', async () => {
      await page.getByTestId('timeline-canvas').click({
        position: { x: 400, y: 200 },
      });
      const keys = page.getByTestId('timeline-keys');
      await expect(keys).toBeFocused();
      const before = await visibleTickSignature(page);
      await page.keyboard.press('-');
      await expect.poll(() => visibleTickSignature(page)).not.toBe(before);
    });

    await test.step('add a second event then verify both persist after reload', async () => {
      await addEvent(page, 'Persisted event', '2024-06-15');

      // Reload the page; the timeline must come back populated.
      await page.reload();
      await page.waitForLoadState('domcontentloaded');

      await expect(eventNamed(page, 'First event')).toBeVisible();
      await expect(eventNamed(page, 'Persisted event')).toBeVisible();
      await expect(page.getByTestId('timeline-empty')).toHaveCount(0);
    });
  });

  test('events: details, drag, undo, delete and find', async ({
    localPageWithProject: page,
  }) => {
    await createTimelineAndOpen(page);
    await addEvent(page, 'Departure', '2024-01-01');
    await addEvent(page, 'Arrival', '2030-01-01');
    await page.getByTestId('timeline-fit').click();
    const departure = eventNamed(page, 'Departure');
    const labelled = () => departure.getAttribute('aria-label');

    await test.step('dragging moves an event, and undo puts it back', async () => {
      const before = await labelled();
      const box = await departure.boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.move(box!.x + 20, box!.y + 12);
      await page.mouse.down();
      await page.mouse.move(box!.x + 220, box!.y + 12, { steps: 5 });
      await expect(page.getByTestId('timeline-drag-date')).toBeVisible();
      await page.mouse.up();
      await expect.poll(labelled).not.toBe(before);
      // A drag is not a click.
      await expect(page.getByTestId('timeline-item-card')).toHaveCount(0);
      await page.getByTestId('timeline-undo').click();
      await expect.poll(labelled).toBe(before);
    });

    await test.step('a click shows the details, which lead to the editor', async () => {
      await departure.click();
      await expect(page.getByTestId('timeline-item-card-title')).toHaveText(
        'Departure'
      );
      await page.getByTestId('timeline-item-card-edit').click();
      // The dialog focuses the title once it has opened. Filled in before
      // that, the new title would end up in front of the old one.
      const title = page.getByTestId('timeline-event-title');
      await expect(title).toBeFocused();
      await title.fill('Setting out');
      await page.getByTestId('timeline-event-save').click();
      await expect(eventNamed(page, 'Setting out')).toBeVisible();
    });

    await test.step('the list finds an event', async () => {
      await page.getByTestId('timeline-list-toggle').click();
      await page.getByTestId('timeline-list-search').fill('arr');
      const results = page.locator('[data-testid^="timeline-list-item-"]');
      await expect(results).toHaveCount(1);
      await results.click();
      await expect(page.getByTestId('timeline-item-card-title')).toHaveText(
        'Arrival'
      );
    });

    await test.step('deleting can be undone from the keyboard', async () => {
      await page.getByTestId('timeline-item-card-delete').click();
      await expect(eventNamed(page, 'Arrival')).toHaveCount(0);
      await page.keyboard.press('ControlOrMeta+z');
      await expect(eventNamed(page, 'Arrival')).toBeVisible();
    });

    await test.step('double-clicking a track adds an event there', async () => {
      const lanes = await page.getByTestId('timeline-lanes').boundingBox();
      expect(lanes).not.toBeNull();
      await page.mouse.dblclick(lanes!.x + 300, lanes!.y + lanes!.height - 40);
      await expect(page.getByTestId('timeline-event-title')).toBeVisible();
    });

    await test.step('a click beside the window keeps what was written', async () => {
      const description = page.getByTestId('timeline-event-description');
      await description.fill('The ferry sinks at dawn.');
      await page.mouse.click(5, 5);
      await expect(description).toHaveValue('The ferry sinks at dawn.');
      await description.press('Escape');
      await expect(description).toHaveCount(0);
    });
  });

  test('eras: centred name and range, background image from library', async ({
    localPageWithProject: page,
  }) => {
    // The media selector dialog checks the server for extra items even in
    // local mode; fulfill that endpoint with an empty list so the fixture's
    // "no API calls in local mode" guard is not tripped.
    await page.route('**/api/v1/media/**', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0 }),
      });
    });

    await createTimelineAndOpen(page);

    await test.step('seed an image into the project media library', async () => {
      await storeRealMediaInIndexedDB(
        page,
        'testuser/test-project',
        'era-bg',
        DEMO_ASSETS.images.cyberCityscape,
        'era-bg.png'
      );
    });

    await test.step('add an era with a background image from the media library', async () => {
      await page.getByTestId('timeline-add-era').click();

      const nameInput = page.getByTestId('timeline-era-name');
      await nameInput.waitFor({ state: 'visible' });
      await nameInput.click();
      await nameInput.fill('Age of Heroes');
      await expect(nameInput).toHaveValue('Age of Heroes');
      await fillDate(page, 'timeline-era-start', '2024-01-01');
      // Gregorian template uses uniform 30-day months, so day 31 is invalid.
      await fillDate(page, 'timeline-era-end', '2024-12-30');

      await page.getByTestId('timeline-era-choose-image').click();
      const mediaDialog = page.getByTestId('media-selector-dialog');
      await expect(mediaDialog).toBeVisible();
      await page.getByTestId('media-selector-item-era-bg').click();
      await page.getByTestId('media-selector-confirm').click();
      await expect(mediaDialog).not.toBeVisible();

      await expect(
        page.getByTestId('timeline-era-image-preview')
      ).toBeVisible();

      const save = page.getByTestId('timeline-era-save');
      await expect(save).toBeEnabled();
      await save.click();
      await expect(nameInput).toHaveCount(0);
    });

    await test.step('era header renders the background image', async () => {
      const chip = page
        .locator('[data-testid^="timeline-era-header-chip-"]')
        .first();
      await expect(chip).toBeVisible();
      await expect(
        page.locator('[data-testid^="timeline-era-header-image-"]').first()
      ).toBeVisible();
    });

    await test.step('name and time range rows are centred within the era span', async () => {
      const centre = async (prefix: string) => {
        const box = await page
          .locator(`[data-testid^="${prefix}"]`)
          .first()
          .boundingBox();
        expect(box).not.toBeNull();
        return box!.x + box!.width / 2;
      };
      // The timeline glides to the new era first.
      await expect(async () => {
        const chip = await centre('timeline-era-header-chip-');
        const name = await centre('timeline-era-label-');
        const dates = await centre('timeline-era-range-');
        expect(Math.abs(name - chip)).toBeLessThan(3);
        expect(Math.abs(dates - chip)).toBeLessThan(3);
      }).toPass({ timeout: 5000 });

      const range = page
        .locator('[data-testid^="timeline-era-range-"]')
        .first();
      await expect(range).toContainText('–');
      await expect(range).toContainText('2024');
    });

    await test.step('era header leads to the editor and exposes resize handles', async () => {
      await page
        .locator('[data-testid^="timeline-era-header-chip-"]')
        .first()
        .click();
      await page.getByTestId('timeline-item-card-edit').click();
      const nameInput = page.getByTestId('timeline-era-name');
      await expect(nameInput).toBeVisible();
      await expect(nameInput).toHaveValue('Age of Heroes');
      await page.keyboard.press('Escape');
      await expect(nameInput).toHaveCount(0);

      // Resize handles are rendered on the header for drag-resizing.
      await expect(
        page
          .locator('[data-testid^="timeline-era-header-handle-start-"]')
          .first()
      ).toBeVisible();
      await expect(
        page.locator('[data-testid^="timeline-era-header-handle-end-"]').first()
      ).toBeVisible();
    });

    await test.step('edit era: floating name label stays visible when focused with a value', async () => {
      await page
        .locator('[data-testid^="timeline-era-header-chip-"]')
        .first()
        .dblclick();

      const nameInput = page.getByTestId('timeline-era-name');
      await expect(nameInput).toBeVisible();
      await expect(nameInput).toHaveValue('Age of Heroes');

      // Focus the filled field — this floats the label. It used to be
      // clipped at the top edge of the dialog's scroll container.
      await nameInput.click();
      const field = page.getByTestId('timeline-era-name-field');
      const label = field.locator('label');
      await expect(label).toHaveClass(/mdc-floating-label--float-above/);

      const content = page.locator('mat-dialog-content');
      const labelBox = await label.boundingBox();
      const contentBox = await content.boundingBox();
      expect(labelBox).not.toBeNull();
      expect(contentBox).not.toBeNull();
      expect(labelBox!.y).toBeGreaterThanOrEqual(contentBox!.y - 1);

      await page.keyboard.press('Escape');
      await expect(nameInput).toHaveCount(0);
    });
  });
});
