/**
 * Project Tree Touch Gestures - Local Mode
 *
 * On a touch screen, a tree row gets `touchend` at the end of every touch
 * that starts on it: taps, but also scroll swipes and drags. Only a tap may
 * toggle a folder or open an element. A swipe or drag that started on an
 * open folder used to collapse it on release, which moved every row below it
 * and lost the user's place in the tree, and dragging a document opened it.
 *
 * The gestures are sent as raw touch points over CDP (Chromium only), so the
 * browser scrolls and the CDK starts its long-press drag just as it would
 * under a finger. Playwright's own touchscreen can only tap.
 *
 * Raw touch points make no `contextmenu`, just as on an iPhone or an iPad, so
 * the menus only open for a resting finger if the app sees to it.
 */
import { type Locator, type Page } from '@playwright/test';

import { Finger, type Point } from '../common/finger';
import {
  createProjectWithTwoSteps,
  expandTreeFolder,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});

async function centreOf(locator: Locator): Promise<Point> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('Element has no bounding box');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * Waits until the tree stops scrolling, since a swipe can leave a fling
 * running, and returns where it stopped.
 */
async function settledScrollTop(tree: Locator): Promise<number> {
  let previous = Number.NaN;
  await expect
    .poll(
      async () => {
        const current = await tree.evaluate(el => el.scrollTop);
        const settled = current === previous;
        previous = current;
        return settled;
      },
      { intervals: [100] }
    )
    .toBe(true);
  return previous;
}

/** Scrolls the tree to the top, so the rows used below are on screen. */
async function scrollTreeToTop(tree: Locator): Promise<void> {
  await settledScrollTop(tree);
  await tree.evaluate(el => el.scrollTo({ top: 0 }));
  await expect.poll(() => tree.evaluate(el => el.scrollTop)).toBe(0);
}

/**
 * Waits for two animation frames, by which time Angular has rendered
 * whatever the last gesture changed, so a test can check that it changed
 * nothing.
 */
async function afterRender(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      )
  );
}

/** Cancels the Move Item dialog that a drop opens. */
async function cancelMoveDialog(page: Page): Promise<void> {
  const cancel = page.getByTestId('move-dialog-cancel');
  await expect(cancel).toBeVisible();
  await cancel.click();
  await expect(cancel).toBeHidden();
}

test.describe('Project tree touch gestures', () => {
  test('swipes and drags leave folders as they were; taps toggle them', async ({
    localPage: page,
  }) => {
    await page.getByTestId('empty-state').waitFor({ state: 'visible' });
    await createProjectWithTwoSteps(
      page,
      'Touch Tree',
      'touch-tree',
      undefined,
      'worldbuilding-demo'
    );
    const projectUrl = page.url();

    // At phone width the tree sits in a drawer behind the menu button.
    await page.getByRole('button', { name: 'Toggle sidebar' }).click();
    const tree = page.getByTestId('project-tree-scroll');
    await expect(tree).toBeVisible();
    // Open enough folders that the tree is taller than the screen.
    for (const name of ['Characters', 'Locations', 'Magic & Lore']) {
      await expandTreeFolder(page, name);
    }

    const finger = await Finger.on(page);
    const characters = page.getByTestId('element-Characters');
    const locations = page.getByTestId('element-Locations');

    await test.step('a swipe that starts on an open folder scrolls past it', async () => {
      await scrollTreeToTop(tree);
      const start = await centreOf(characters);
      await finger.swipe(start, { x: start.x, y: start.y - 300 });

      expect(await settledScrollTop(tree)).toBeGreaterThan(0);
      await afterRender(page);
      expect(await characters.getAttribute('aria-expanded')).toBe('true');
    });

    await test.step('dragging an open folder leaves it open', async () => {
      await scrollTreeToTop(tree);
      const start = await centreOf(locations);
      await finger.drag(start, { x: start.x, y: start.y - 50 });
      await cancelMoveDialog(page);

      expect(await locations.getAttribute('aria-expanded')).toBe('true');
    });

    await test.step('dragging a document does not open it', async () => {
      await scrollTreeToTop(tree);
      const start = await centreOf(
        page.getByTestId('element-Elara Nightwhisper')
      );
      await finger.drag(start, { x: start.x, y: start.y + 50 });
      await cancelMoveDialog(page);

      expect(page.url()).toBe(projectUrl);
      await expect(tree).toBeVisible();
    });

    await test.step('a document can be dragged to the first place in its folder', async () => {
      await scrollTreeToTop(tree);
      const names = () =>
        tree
          .locator('[data-level="1"] > .node-title')
          .allTextContents()
          .then(all => all.slice(0, 3).map(name => name.trim()));
      const [first, second, third] = await names();
      const start = await centreOf(page.getByTestId(`element-${third}`));
      await finger.drag(
        start,
        await centreOf(page.getByTestId(`element-${first}`))
      );
      const confirm = page.getByTestId('move-dialog-confirm');
      await confirm.click();
      await expect(confirm).toBeHidden();

      await expect.poll(names).toEqual([third, first, second]);
    });

    await test.step('a tap still toggles a folder', async () => {
      await scrollTreeToTop(tree);
      await characters.tap();
      await expect(characters).toHaveAttribute('aria-expanded', 'false');
      await characters.tap();
      await expect(characters).toHaveAttribute('aria-expanded', 'true');
    });

    await test.step('and opens no menu, not even later', async () => {
      const at = await centreOf(characters);
      const lifted = await page.evaluate(() => Date.now());
      await finger.tap(at);
      await page.waitForFunction(since => Date.now() - since > 700, lifted);
      await expect(page.getByTestId('context-menu')).toHaveCount(0);
    });
  });

  test('a finger that rests on a row opens its menu', async ({
    localPage: page,
  }) => {
    await page.getByTestId('empty-state').waitFor({ state: 'visible' });
    await createProjectWithTwoSteps(
      page,
      'Touch Menu',
      'touch-menu',
      undefined,
      'worldbuilding-demo'
    );
    const projectUrl = page.url();
    await page.getByRole('button', { name: 'Toggle sidebar' }).click();
    await expandTreeFolder(page, 'Characters');

    const finger = await Finger.on(page);
    const menu = page.getByTestId('context-menu');
    const characters = page.getByTestId('element-Characters');
    const elara = page.getByTestId('element-Elara Nightwhisper');
    const menuShows = () => expect(menu).toBeVisible();

    await test.step('and lifting it opens nothing else', async () => {
      await finger.hold(await centreOf(elara), menuShows);
      await afterRender(page);
      await expect(menu).toBeVisible();
      expect(page.url()).toBe(projectUrl);

      await menu.getByRole('menuitem', { name: 'Rename' }).tap();
      await page.getByTestId('rename-input').fill('Elara Dawnwhisper');
      await page.getByTestId('rename-confirm-button').tap();
      await expect(page.getByTestId('element-Elara Dawnwhisper')).toBeVisible();
    });

    await test.step('a folder stays as it was', async () => {
      await finger.hold(await centreOf(characters), menuShows);
      await afterRender(page);
      await expect(menu).toBeVisible();
      expect(await characters.getAttribute('aria-expanded')).toBe('true');
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
    });

    await test.step('a tap on another row only closes the menu', async () => {
      const renamed = page.getByTestId('element-Elara Dawnwhisper');
      await finger.hold(await centreOf(renamed), menuShows);
      const locations = page.getByTestId('element-Locations');
      await finger.tap(await centreOf(locations));
      await expect(menu).toBeHidden();
      await afterRender(page);
      expect(await locations.getAttribute('aria-expanded')).toBe('false');

      await finger.hold(await centreOf(characters), menuShows);
      await finger.tap(await centreOf(renamed));
      await expect(menu).toBeHidden();
      await afterRender(page);
      expect(page.url()).toBe(projectUrl);
    });

    await test.step('the menu gives way when the finger goes on to drag', async () => {
      const start = await centreOf(characters);
      await finger.drag(start, { x: start.x, y: start.y + 90 }, menuShows);
      await expect(menu).toBeHidden();
      await cancelMoveDialog(page);
    });
  });

  test.describe('on a tablet', () => {
    test.use({ viewport: { width: 1024, height: 768 } });

    test('a finger that rests on a tab opens its menu', async ({
      localPageWithProject: page,
    }) => {
      await page.goto('/testuser/test-project');
      await page.getByTestId('element-README').tap();
      const readme = page.getByTestId('tab-README');
      await expect(readme).toHaveAttribute('aria-selected', 'true');
      const home = page.getByTestId('home-tab-button');
      await home.tap();
      await expect(home).toHaveAttribute('aria-selected', 'true');

      const finger = await Finger.on(page);
      const menu = page.getByTestId('tab-context-menu');
      await finger.hold(await centreOf(readme.locator('.tab-name')), () =>
        expect(menu).toBeVisible()
      );
      await afterRender(page);
      await expect(menu).toBeVisible();
      await expect(home).toHaveAttribute('aria-selected', 'true');
    });
  });
});
