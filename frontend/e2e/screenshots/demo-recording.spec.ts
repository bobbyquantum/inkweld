/**
 * Demo Recording
 *
 * Records the animated tour on the docs home page: writing a scene, linking a
 * character, then opening their page, the timeline and the character web.
 * Produces a GIF per color scheme, and a still for visitors who prefer
 * reduced motion.
 */

import { type Page } from '@playwright/test';
import { join } from 'path';

import {
  createProjectWithTwoSteps,
  dismissToastIfPresent,
  expandTreeFolder,
} from '../common/test-helpers';
import { DemoRecorder } from './demo-recorder';
import { expect, test } from './fixtures';
import { ensureDirectory } from './screenshot-helpers';

const OUTPUT_DIR = join(
  process.cwd(),
  '..',
  'docs',
  'site',
  'static',
  'img',
  'generated'
);

// Small enough for the text to stay readable at the size the page shows it,
// with extra pixels for high-density screens.
test.use({
  viewport: { width: 1080, height: 660 },
  deviceScaleFactor: 1.5,
});

/** Create the demo project and a scene that is already under way. */
async function setupScene(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('empty-state').waitFor();
  await createProjectWithTwoSteps(
    page,
    'The Moonveil Accord',
    'moonveil-accord',
    undefined,
    'worldbuilding-demo'
  );
  await dismissToastIfPresent(page);

  await expandTreeFolder(page, 'Characters');
  await expandTreeFolder(page, 'Chronicles');
  await page.getByTestId('element-Chronicles').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New Element' }).click();
  await page.getByTestId('element-type-item').click();
  await page.getByTestId('element-name-input').fill('The Silver Path');
  await page.getByTestId('create-element-button').click();
  await page.locator('mat-dialog-container').waitFor({ state: 'hidden' });

  await page.locator('.ProseMirror').click();
  await page.getByTestId('toolbar-heading').click();
  await page.getByRole('menuitem', { name: 'Heading 1' }).click();
  await page.getByRole('menu').waitFor({ state: 'hidden' });
  await page.keyboard.type('The Silver Path');
  await page.keyboard.press('Enter');
  await page.keyboard.type(
    'The last lantern in Silverhollow went out a little after midnight, and nobody went to relight it.'
  );
  await page.keyboard.press('Enter');
  await page.keyboard.type(
    'Everyone in town knew what a dark lantern meant. Something had come down out of the trees.'
  );
  await page.keyboard.press('Enter');
}

async function recordTour(page: Page, scheme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
  await setupScene(page);

  const recorder = new DemoRecorder(page);
  await recorder.start(700, 520);
  await recorder.hold(700);

  await test.step('write a scene and link a character', async () => {
    await recorder.type('Snow had covered the trail by the time ');
    await page.keyboard.type('@');
    const results = page.getByTestId('element-ref-popup');
    await results.waitFor();
    await recorder.hold(400);
    await recorder.type('ela', 150);
    await expect(results).toContainText('Elara Nightwhisper');
    await expect(results).not.toContainText('Aetheria');
    await recorder.hold(800);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('element-ref')).toBeVisible();
    await recorder.type(' reached the forest gate.');
    await recorder.hold(400);
  });

  await test.step('preview the character', async () => {
    await recorder.pointAt(page.getByTestId('element-ref'));
    const preview = page.getByTestId('element-ref-tooltip');
    await expect(preview.locator('img')).toBeVisible();
    await recorder.hold(1700);
    await recorder.saveStill(join(OUTPUT_DIR, `demo-tour-${scheme}.png`));
  });

  await test.step('open the character', async () => {
    await recorder.click(page.getByTestId('element-Elara Nightwhisper'));
    await expect(page.getByTestId('sidenav-thumbnail')).toBeVisible();
    await recorder.hold(1300);
    await recorder.click(page.getByTestId('nav-abilities'));
    await expect(
      page.getByText('Learned skills and proficiencies')
    ).toBeVisible();
    await recorder.hold(1500);
  });

  await test.step('open the timeline', async () => {
    await recorder.click(page.getByTestId('element-Moonveil Chronicle'));
    const birth = page.getByTestId('timeline-event-body-ev-elara-birth');
    await expect(birth).toBeVisible();
    await recorder.hold(1500);
    await recorder.click(birth);
    await expect(page.getByTestId('timeline-item-card')).toBeVisible();
    await recorder.hold(1800);
  });

  await test.step('open the character web', async () => {
    const chart = page.getByTestId('chart-area');
    await recorder.click(page.getByTestId('element-Character Web'));
    await chart.locator('canvas').first().waitFor();
    // The attribute follows the layout's start by a render
    await page.evaluate(
      () => new Promise(done => requestAnimationFrame(() => setTimeout(done)))
    );
    await expect(chart).toHaveAttribute('data-layout-running', 'false');
    await recorder.hold(2600);
  });

  await recorder.save(join(OUTPUT_DIR, `demo-tour-${scheme}.gif`));
}

test.describe('Demo Recording', () => {
  test.beforeAll(() => ensureDirectory(OUTPUT_DIR));

  test('demo tour — light mode', async ({ offlinePage: page }) => {
    await recordTour(page, 'light');
  });

  test('demo tour — dark mode', async ({ offlinePage: page }) => {
    await recordTour(page, 'dark');
  });
});
