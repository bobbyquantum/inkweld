/**
 * Prose and canvas tabs of worldbuilding elements - Server Mode
 *
 * A prose tab shares the Yjs document of its element, and a canvas tab the
 * project's. This spec checks that both reach another open window live, that
 * fields and prose edited together keep both edits, that writing goes on after
 * the local copy is removed and downloaded again, and that a browser without
 * one gets everything from the server.
 */
import { type Page } from '@playwright/test';

import {
  addTemplateContentTab,
  createProjectWithTwoSteps,
  openCharacterTemplate,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

const NAME = 'Thornfolk';

const prose = (page: Page) =>
  page.getByTestId('prose-tab-editor').locator('.ProseMirror');

/**
 * Opens the only project of the home page, which is not on this device, once
 * the element is there. Before that its tab only says that it isn't.
 */
async function downloadAndOpen(page: Page, elementId: string): Promise<void> {
  await page.getByTestId('project-card').first().click();
  const begin = page.getByTestId('cover-open-begin');
  await expect(begin).toContainText('Download to this device');
  await begin.click();
  await expect(begin).toContainText('Begin');
  await expect
    .poll(() =>
      page.evaluate(
        async id =>
          (await indexedDB.databases()).some(({ name }) => name?.endsWith(id)),
        elementId
      )
    )
    .toBe(true);
  await begin.click();
}

test.describe('Prose and canvas tabs', () => {
  test('should sync between windows and load from the server', async ({
    authenticatedPage: pageA,
  }) => {
    test.setTimeout(180_000);
    await pageA.setViewportSize({ width: 1600, height: 900 });
    await createProjectWithTwoSteps(
      pageA,
      'Content Tabs',
      `content-tabs-${Date.now()}`,
      undefined,
      'worldbuilding-empty'
    );

    await openCharacterTemplate(pageA);
    const proseKey = await addTemplateContentTab(pageA, 'Backstory', 'prose');
    const canvasKey = await addTemplateContentTab(
      pageA,
      'Family tree',
      'canvas'
    );
    await pageA.getByTestId('toolbar-home-button').click();
    await pageA.getByTestId('create-new-element').click();
    await pageA.getByTestId('element-type-character-v1').click();
    await pageA.getByTestId('element-name-input').fill(NAME);
    await pageA.getByTestId('create-element-button').click();
    await expect(pageA.locator('mat-dialog-container')).toBeHidden();
    await pageA.getByTestId(`element-${NAME}`).click();
    await pageA.getByTestId(`nav-${proseKey}`).click();
    await expect(prose(pageA)).toBeVisible();

    const elementId = new URL(pageA.url()).pathname.split('/').at(-1)!;

    const pageB = await pageA.context().newPage();
    await pageB.setViewportSize({ width: 1600, height: 900 });
    await pageB.goto(pageA.url());

    await test.step('prose written in one window appears in the other', async () => {
      await pageB.getByTestId(`nav-${proseKey}`).click();
      await expect(prose(pageB)).toBeVisible();
      await prose(pageA).click();
      await pageA.keyboard.type('Born under a bell.');
      await expect(prose(pageB)).toContainText('Born under a bell.');
    });

    await test.step('a field edited meanwhile is kept', async () => {
      await pageB.getByTestId('nav-basic').click();
      const field = pageB.getByTestId('field-input-fullName');
      await field.fill('Thorn of the Fold');
      await field.blur();
      await prose(pageA).press('End');
      await pageA.keyboard.type(' It cracked.');
      await pageB.getByTestId(`nav-${proseKey}`).click();
      await expect(prose(pageB)).toHaveText('Born under a bell. It cracked.');
      await pageA.getByTestId('nav-basic').click();
      await expect(pageA.getByTestId('field-input-fullName')).toHaveValue(
        'Thorn of the Fold'
      );
    });

    await test.step('a canvas changed in one window changes in the other', async () => {
      await pageA.getByTestId(`nav-${canvasKey}`).click();
      await pageB.getByTestId(`nav-${canvasKey}`).click();
      await expect(pageA.getByTestId('layer-item')).toHaveCount(1);
      await expect(pageB.getByTestId('layer-item')).toHaveCount(1);
      await pageA.getByTestId('add-layer-button').click();
      await expect(pageB.getByTestId('layer-item')).toHaveCount(2);
    });

    await test.step('text written after a new download in the same window is stored', async () => {
      // Another window would keep the databases open
      await pageB.close();
      await pageA.getByTestId('sidebar-exit-button').click();
      const card = pageA.getByTestId('project-card').first();
      await card.getByTestId('project-card-kebab').click();
      await pageA.getByTestId('project-card-deactivate').click();
      await pageA.getByTestId('confirm-delete-button').click();
      await expect(card.getByTestId('download-hint')).toBeVisible();

      await downloadAndOpen(pageA, elementId);
      await pageA.getByTestId(`element-${NAME}`).click();
      await pageA.getByTestId(`nav-${proseKey}`).click();
      await expect(prose(pageA)).toHaveText('Born under a bell. It cracked.');
      await prose(pageA).press('End');
      await pageA.keyboard.type(' Nobody rang it.');
    });

    await test.step('a browser without a local copy gets both', async () => {
      const signedIn = await pageA.context().storageState();
      const context = await pageA
        .context()
        .browser()!
        .newContext({
          reducedMotion: 'reduce',
          storageState: signedIn,
          viewport: { width: 1600, height: 900 },
        });
      const fresh = await context.newPage();
      await fresh.goto('/');
      await downloadAndOpen(fresh, elementId);
      await fresh.getByTestId(`element-${NAME}`).click();
      await fresh.getByTestId(`nav-${proseKey}`).click();
      await expect(prose(fresh)).toHaveText(
        'Born under a bell. It cracked. Nobody rang it.'
      );
      await fresh.getByTestId(`nav-${canvasKey}`).click();
      await expect(fresh.getByTestId('layer-item')).toHaveCount(2);
      await context.close();
    });
  });
});
