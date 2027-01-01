/**
 * Writing with a Finger - Local Mode
 *
 * What a touch screen needs and a mouse doesn't: windows at the words that
 * stay above the keyboard, fields with letters large enough that an iPhone
 * doesn't magnify the page for them, buttons that can be seen before they are
 * pressed, and bars and lists that scroll wherever the finger starts.
 *
 * There is no real keyboard here. Android makes the page lower for its own,
 * and an iPhone lays it over the page and only makes the visual viewport
 * smaller; the tests do both.
 */
import { devices, type Locator, type Page } from '@playwright/test';

import { pressShortcut } from '../common';
import { Finger, type Point } from '../common/finger';
import {
  createProjectWithTwoSteps,
  expandTreeFolder,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

/** Safari on an iPhone magnifies the page for fields with smaller letters. */
const LEAST_LETTERS = 16;

const PHONE = { width: 412, height: 780 };
/** What an open keyboard leaves of the height of that phone. */
const ABOVE_THE_KEYBOARD = 480;

async function openDemoProject(
  page: Page,
  slug: string,
  template = 'worldbuilding-demo'
): Promise<void> {
  await page.getByTestId('empty-state').waitFor({ state: 'visible' });
  await createProjectWithTwoSteps(
    page,
    'Harbour Lights',
    slug,
    undefined,
    template
  );
}

/** The keyboard of an iPhone covers the page, which stays as high as it was. */
async function coverWithKeyboard(page: Page, height: number): Promise<void> {
  await page.evaluate(visible => {
    const viewport = globalThis.visualViewport!;
    Object.defineProperty(viewport, 'height', {
      configurable: true,
      value: visible,
    });
    viewport.dispatchEvent(new Event('resize'));
  }, height);
}

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error('It is not on the page');
  return box;
}

/** The lowest point of something, in pixels from the top of the screen. */
async function lowerEdge(locator: Locator): Promise<number> {
  const { y, height } = await boxOf(locator);
  return y + height;
}

async function centreOf(locator: Locator): Promise<Point> {
  const { x, y, width, height } = await boxOf(locator);
  return { x: x + width / 2, y: y + height / 2 };
}

const letters = (field: Locator) =>
  field.evaluate(element => parseFloat(getComputedStyle(element).fontSize));

test.describe('On a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test('windows at the words stay above the keyboard', async ({
    localPage: page,
  }) => {
    await openDemoProject(page, 'phone-windows');
    await page.getByRole('button', { name: 'Toggle sidebar' }).click();
    await page.getByTestId('element-README').click();
    const text = page.getByTestId('document-editor').locator('.ProseMirror');
    await text.fill('The ferry left at two in the morning.\n'.repeat(30));
    const lines = text.locator('p');
    const toTheMiddle = (line: Locator) =>
      line.evaluate(element => element.scrollIntoView({ block: 'center' }));

    await test.step('the answer to a comment, on Android', async () => {
      const line = lines.nth(12);
      await toTheMiddle(line);
      await line.click({ clickCount: 3 });
      await pressShortcut(page, 'Alt+m');
      await page.getByTestId('comment-text-input').fill('Which harbour?');
      await page.getByTestId('submit-comment-btn').click();
      await expect(page.getByTestId('comment-text-input')).toBeHidden();

      await toTheMiddle(line);
      await line.locator('.comment-highlight').first().tap();
      const answer = page.getByTestId('comment-reply-input');
      await answer.tap();
      expect(await letters(answer)).toBeGreaterThanOrEqual(LEAST_LETTERS);

      await page.setViewportSize({ ...PHONE, height: ABOVE_THE_KEYBOARD });
      await expect(answer).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId('comment-reply-btn')).toBeInViewport({
        ratio: 1,
      });
      await answer.fill('The old one.');
      await answer.press('Enter');
      await expect(page.getByTestId('comment-popover')).toContainText(
        'The old one.'
      );
      await page.getByTestId('comment-close-btn').tap();
      await page.setViewportSize(PHONE);
    });

    // Not the one with the comment, whose window would open again
    const line = lines.nth(17);
    await test.step('the menu of a selection, on an iPhone', async () => {
      await toTheMiddle(line);
      await coverWithKeyboard(page, ABOVE_THE_KEYBOARD);
      await line.click({ clickCount: 3 });
      const menu = page.getByTestId('editor-floating-menu');
      await expect(menu).toBeVisible();
      await expect
        .poll(() => lowerEdge(menu))
        .toBeLessThanOrEqual(ABOVE_THE_KEYBOARD);
    });

    await test.step('and the list behind @', async () => {
      // Not by an arrow key: the browser lets three clicks select up to the
      // next paragraph, and the cursor could end up there
      await line.click();
      await page.keyboard.press('End');
      await toTheMiddle(line);
      await page.keyboard.type(' @');
      const list = page.getByTestId('element-ref-popup');
      await expect(list).toBeVisible();
      await expect(page.getByTestId('element-ref-result-item')).not.toHaveCount(
        0
      );
      expect(await lowerEdge(list)).toBeLessThanOrEqual(ABOVE_THE_KEYBOARD);
      expect(
        await letters(page.getByTestId('element-ref-search-input'))
      ).toBeGreaterThanOrEqual(LEAST_LETTERS);
    });

    await test.step('the menu of a name, for a finger on its last letters', async () => {
      await page.getByTestId('element-ref-result-item').first().tap();
      const { x, y, width, height } = await boxOf(
        line.getByTestId('element-ref')
      );
      const finger = await Finger.on(page);
      await finger.hold({ x: x + width - 4, y: y + height / 2 }, () =>
        expect(page.getByTestId('element-ref-context-menu')).toBeVisible()
      );
      // Lifting it is no tap, which would close the menu again
      const goTo = page.getByTestId('context-menu-navigate');
      await expect(goTo).toBeInViewport({ ratio: 1 });
    });
  });
});

test.describe('On an Android phone', () => {
  test.use({
    viewport: { width: 360, height: 640 },
    hasTouch: true,
    isMobile: true,
    // Material's tooltips go by it
    userAgent: devices['Pixel 7'].userAgent,
  });

  test('a swipe scrolls over buttons that have a tooltip', async ({
    localPage: page,
  }) => {
    await openDemoProject(page, 'phone-tooltips', 'script-demo');
    await page.getByRole('button', { name: 'Toggle sidebar' }).click();
    await expandTreeFolder(page, 'Last Light');
    await page.getByTestId('element-Cliff Path').click();
    const bar = page.locator('.scene-strip');
    const place = page.getByTestId('scene-strip-location-set-cliff');
    const finger = await Finger.on(page);

    const start = await centreOf(place);
    await finger.swipe(start, { x: start.x - 150, y: start.y });
    await expect
      .poll(() => bar.evaluate(element => element.scrollLeft))
      .toBeGreaterThan(0);

    // A finger that rests there still learns what the button is for
    await finger.hold(await centreOf(place), () =>
      expect(page.locator('mat-tooltip-component')).toHaveText(
        'Location — click to open'
      )
    );
  });
});

test.describe('On a tablet', () => {
  test.use({
    viewport: { width: 820, height: 620 },
    hasTouch: true,
    isMobile: true,
  });

  test('a swipe scrolls over what can be dragged, and buttons show', async ({
    localPage: page,
  }) => {
    await openDemoProject(page, 'tablet-lists');
    await page.getByTestId('element-Geography').click({ button: 'right' });
    await page.getByTestId('context-menu-open-folder').click();
    await page.getByTestId('folder-view-list').click();
    const rows = page.locator('.element-table tbody tr');
    const names = rows.locator('.element-name');
    await expect(rows).toHaveCount(6);
    const order = await names.allTextContents();
    const finger = await Finger.on(page);

    await test.step('a swipe that starts on a row leaves it in its place', async () => {
      const folder = page.locator('.folder-editor-container');
      const start = await centreOf(rows.nth(3));
      await finger.swipe(start, { x: start.x, y: start.y - 150 });
      await expect
        .poll(() => folder.evaluate(element => element.scrollTop))
        .toBeGreaterThan(0);
      expect(await names.allTextContents()).toEqual(order);
    });

    await test.step('a finger that rests first takes the row along', async () => {
      const start = await centreOf(rows.nth(3));
      const end = await centreOf(rows.nth(1));
      // The CDK goes by the clock of the page
      const down = await page.evaluate(() => Date.now());
      await finger.drag(start, end, async () => {
        await page.waitForFunction(at => Date.now() - at > 600, down);
      });
      await expect(names.nth(1)).toHaveText(order[3]);
    });

    await test.step('the X of a tab can be seen before it is pressed', async () => {
      await page.getByTestId('element-README').click();
      const other = page.getByTestId('tab-Geography');
      await expect(other).toHaveAttribute('aria-selected', 'false');
      await expect(other.locator('.close-tab-button')).toHaveCSS(
        'opacity',
        '0.6'
      );
    });
  });
});
