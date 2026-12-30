/**
 * Writing with a Finger - Local Mode
 *
 * What a touch screen needs and a mouse doesn't: windows at the words that
 * stay above the keyboard, fields with letters large enough that an iPhone
 * doesn't magnify the page for them, buttons that can be seen before they are
 * pressed, and lists that scroll where their rows can also be dragged.
 *
 * There is no real keyboard here. Android makes the page lower for its own,
 * and an iPhone lays it over the page and only makes the visual viewport
 * smaller; the tests do both.
 */
import { type Locator, type Page } from '@playwright/test';

import { pressShortcut } from '../common';
import { Finger, type Point } from '../common/finger';
import { createProjectWithTwoSteps } from '../common/test-helpers';
import { expect, test } from './fixtures';

/** Safari on an iPhone magnifies the page for fields with smaller letters. */
const LEAST_LETTERS = 16;

const PHONE = { width: 412, height: 780 };
/** What an open keyboard leaves of the height of that phone. */
const ABOVE_THE_KEYBOARD = 480;

async function openDemoProject(page: Page, slug: string): Promise<void> {
  await page.getByTestId('empty-state').waitFor({ state: 'visible' });
  await createProjectWithTwoSteps(
    page,
    'Harbour Lights',
    slug,
    undefined,
    'worldbuilding-demo'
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

/** The lowest point of something, in pixels from the top of the screen. */
async function lowerEdge(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('It is not on the page');
  return box.y + box.height;
}

async function centreOf(locator: Locator): Promise<Point> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('It is not on the page');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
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
    const line = text.locator('p').nth(15);
    const toTheMiddle = () =>
      line.evaluate(element => element.scrollIntoView({ block: 'center' }));

    await test.step('the answer to a comment, on Android', async () => {
      await toTheMiddle();
      await line.click({ clickCount: 3 });
      await pressShortcut(page, 'Alt+m');
      await page.getByTestId('comment-text-input').fill('Which harbour?');
      await page.getByTestId('submit-comment-btn').click();
      await expect(page.getByTestId('comment-text-input')).toBeHidden();

      await toTheMiddle();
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

    await test.step('the menu of a selection, on an iPhone', async () => {
      await toTheMiddle();
      await coverWithKeyboard(page, ABOVE_THE_KEYBOARD);
      await line.click({ clickCount: 3 });
      const menu = page.getByTestId('editor-floating-menu');
      await expect(menu).toBeVisible();
      await expect
        .poll(() => lowerEdge(menu))
        .toBeLessThanOrEqual(ABOVE_THE_KEYBOARD);
    });

    await test.step('and the list behind @', async () => {
      await page.keyboard.press('ArrowRight');
      await toTheMiddle();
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
      await finger.drag(start, end, () => page.waitForTimeout(600));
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
