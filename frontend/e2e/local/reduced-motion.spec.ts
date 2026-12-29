/**
 * Less Motion - Local Mode
 *
 * Every suite runs with "reduce motion" switched on. Changes have to take
 * effect at once then: a menu that is measured or drawn in its old place for
 * a moment ends up below the window, or a tooltip opens under the mouse there
 * and takes the next Escape key.
 */
import { type Page } from '@playwright/test';

import { expect, test } from './fixtures';

/** Presses a button and looks where its menu stands in each of five frames. */
function placesOfMenu(page: Page, testId: string): Promise<string[]> {
  return page.getByTestId(testId).evaluate(
    (button: HTMLElement) =>
      new Promise<string[]>(resolve => {
        const places: string[] = [];
        const look = () => {
          const menu = document.querySelector('.cdk-overlay-pane');
          if (menu) {
            const { left, top } = menu.getBoundingClientRect();
            places.push(`${Math.round(left)}, ${Math.round(top)}`);
          }
          if (places.length === 5) resolve(places);
          else requestAnimationFrame(look);
        };
        button.click();
        requestAnimationFrame(look);
      })
  );
}

test.describe('With less motion', () => {
  test('a menu stands at its place from the first moment on', async ({
    localPage: page,
  }) => {
    await expect(page.getByTestId('user-menu-button')).toBeVisible();

    const [first, ...later] = await placesOfMenu(page, 'user-menu-button');

    expect(later).toEqual([first, first, first, first]);
  });

  test('the menu of a chapter fits, each time it opens', async ({
    localPageWithProject: page,
  }) => {
    await page.goto('/testuser/test-project');
    // Not a phone's layout: the rows are about in the middle of the page here
    await page.setViewportSize({ width: 780, height: 304 });
    const chapter = page.getByTestId('element-README');
    const menu = page.getByTestId('context-menu');
    // The second time used to put the end of the menu below the screen
    for (const time of ['first', 'second']) {
      await test.step(`the ${time} time`, async () => {
        await chapter.click({ button: 'right' });
        // Not all of it: 2 px of the space under its last entry are cut off
        await expect(menu).toBeInViewport({ ratio: 0.99 });
        const last = page.getByTestId('context-menu-pin');
        await last.scrollIntoViewIfNeeded();
        await expect(last).toBeInViewport({ ratio: 1 });
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
      });
    }
  });
});
