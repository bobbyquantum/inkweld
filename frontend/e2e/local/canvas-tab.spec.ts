/**
 * Canvas Element E2E Tests - Local Mode
 *
 * Tests that verify the Canvas element type works correctly in local mode:
 * - Creating a canvas element and opening the canvas tab
 * - Sidebar: layers panel, objects panel
 * - Layer CRUD (add, rename, duplicate, delete, reorder)
 * - Layer visibility and lock toggles
 * - Toolbar tool switching and zoom controls
 * - Sidebar collapse / expand
 * - Objects list (empty state)
 * - Context menu presence
 *
 * Note: Actual drawing interactions on the Konva stage are not tested here,
 * as they require simulating pointer events at canvas-level coordinates.
 * The toolbar, sidebar, and layer operations are all standard Angular/HTML
 * and are the primary focus of these tests.
 *
 * NOTE: Tests are consolidated into a small number of `test()` blocks using
 * `test.step()` so we only pay the project + canvas-element creation cost
 * once per group. Each step leaves the UI in a state that the next step can
 * build on (or resets explicitly).
 */

import { type Page } from '@playwright/test';
import { readFile } from 'fs/promises';

import { Finger } from '../common/finger';
import {
  DEMO_ASSETS,
  getDemoAssetPath,
  openProjectFromGrid,
} from '../common/test-helpers';
import { expect, test } from './fixtures';
// ─────────────────────────────────────────────────────────────────────────────
// Helper: create a canvas element and navigate into it
// ─────────────────────────────────────────────────────────────────────────────

async function createCanvasAndOpen(page: Page) {
  // A wide viewport keeps every toolbar group on the row. Overflow into the
  // "more" chevron is real behaviour at narrower widths and is covered by its
  // own steps below; the rest of these assume the controls are directly
  // clickable.
  await page.setViewportSize({ width: 1600, height: 900 });

  // Navigate into the project
  await openProjectFromGrid(page);
  await page.waitForURL(/\/.+\/.+/);

  // Open the new-element dialog
  await page.getByTestId('create-new-element').click();

  // Select the Canvas element type
  await page.getByTestId('element-type-canvas').click();

  // Fill in the element name
  const nameInput = page.getByTestId('element-name-input');
  await nameInput.waitFor({ state: 'visible' });
  await nameInput.fill('My Canvas');

  // Submit
  await page.getByTestId('create-element-button').click();
  // A canvas is set up (size + page colours) before it is created.
  await page.getByTestId('canvas-setup-confirm').click();

  // Wait for the element to appear in the tree and the tab to open
  await expect(page.getByTestId('element-My Canvas')).toBeVisible();

  // The canvas tab should now be open — wait for the canvas container
  await expect(page.getByTestId('canvas-container')).toBeVisible();
}

/**
 * Constrains the canvas toolbar to a pixel width by injecting a style rule,
 * then waits for the ResizeObserver and Angular to settle. Mirrors the
 * approach used by the editor toolbar's overflow tests.
 */
async function constrainToolbarWidth(page: Page, widthPx: number) {
  await page.evaluate(w => {
    const style = document.createElement('style');
    style.setAttribute('data-canvas-toolbar-constraint', 'true');
    style.textContent = `[data-testid="canvas-toolbar"] { max-width: ${w}px !important; }`;
    document.head.append(style);
    document.body.getBoundingClientRect();
  }, widthPx);
}

/** Removes the injected constraint so the toolbar returns to full width. */
async function releaseToolbarWidth(page: Page) {
  await page.evaluate(() => {
    document.querySelector('style[data-canvas-toolbar-constraint]')?.remove();
    document.body.getBoundingClientRect();
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────────────

test.describe('Canvas Tab', () => {
  test('sidebar, and layers: add, rename, duplicate, delete, reorder, opacity, toggles', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);

    await test.step('canvas tab opens with toolbar and stage', async () => {
      await expect(page).toHaveURL(/canvas\/.+/);
      await expect(page.getByTestId('canvas-stage')).toBeVisible();
    });

    await test.step('sidebar shows layers and objects panels', async () => {
      const sidebar = page.getByTestId('canvas-sidebar');
      await expect(sidebar).toBeVisible();
      await expect(sidebar.getByTestId('layers-header')).toBeVisible();
      await expect(sidebar.getByTestId('objects-header')).toBeVisible();
    });

    await test.step('default Layer 1 is present', async () => {
      await expect(
        page
          .getByTestId('canvas-sidebar')
          .getByTestId('layer-name')
          .filter({ hasText: 'Layer 1' })
      ).toBeVisible();
    });

    await test.step('objects list shows empty state', async () => {
      await expect(
        page.getByTestId('canvas-sidebar').getByTestId('objects-empty')
      ).toBeVisible();
    });

    await test.step('sidebar sections collapse and remember their state', async () => {
      const sidebar = page.getByTestId('canvas-sidebar');
      await expect(sidebar.getByTestId('layer-item').first()).toBeVisible();

      await page.getByTestId('section-toggle-layers').click();
      await expect(sidebar.getByTestId('layer-item').first()).toBeHidden();

      await page.reload();
      await expect(page.getByTestId('canvas-sidebar')).toBeVisible();
      await expect(
        page.getByTestId('canvas-sidebar').getByTestId('layer-item').first()
      ).toBeHidden();

      await page.getByTestId('section-toggle-layers').click();
      await expect(
        page.getByTestId('canvas-sidebar').getByTestId('layer-item').first()
      ).toBeVisible();
    });

    await test.step('sidebar can collapse and expand', async () => {
      await expect(page.getByTestId('canvas-sidebar')).toBeVisible();

      await page
        .getByTestId('canvas-sidebar')
        .getByTestId('sidebar-collapse-button')
        .click();

      await expect(page.getByTestId('canvas-sidebar')).not.toBeVisible();
      await expect(page.getByTestId('canvas-collapsed-sidebar')).toBeVisible();

      await page
        .getByTestId('canvas-collapsed-sidebar')
        .getByTestId('sidebar-expand-button')
        .click();

      await expect(page.getByTestId('canvas-sidebar')).toBeVisible();
    });

    const sidebar = page.getByTestId('canvas-sidebar');

    await test.step('rename Layer 1 → Background via context menu', async () => {
      await sidebar
        .getByTestId('layer-item')
        .first()
        .getByTestId('layer-menu-button')
        .click();

      await page.getByTestId('layer-rename').click();

      const input = page.getByTestId('rename-input');
      await input.waitFor({ state: 'visible' });
      await expect(input).not.toHaveValue('');
      await input.clear();
      await input.fill('Background');
      await expect(input).toHaveValue('Background');

      const confirmButton = page.getByTestId('rename-confirm-button');
      await expect(confirmButton).toBeEnabled();
      await confirmButton.click();
      await expect(input).not.toBeVisible();

      await expect(
        sidebar.getByTestId('layer-name').filter({ hasText: 'Background' })
      ).toBeVisible();
    });

    await test.step('duplicate the layer (now 2 layers)', async () => {
      await sidebar
        .getByTestId('layer-item')
        .first()
        .getByTestId('layer-menu-button')
        .click();
      await page.getByTestId('layer-duplicate').click();

      await expect(sidebar.getByTestId('layer-item')).toHaveCount(2);
      // Both layers should reference "Background" name
      await expect(sidebar.getByTestId('layer-name').nth(1)).toContainText(
        'Background'
      );
    });

    await test.step('delete the duplicate (back to 1 layer)', async () => {
      await page.mouse.move(0, 0);

      await sidebar
        .getByTestId('layer-item')
        .first()
        .getByTestId('layer-menu-button')
        .click();

      await page.getByTestId('layer-delete').click();

      const confirmButton = page.getByTestId('confirm-delete-button');
      await expect(confirmButton).toBeVisible();
      await confirmButton.click();
      await expect(confirmButton).not.toBeVisible();

      await expect(sidebar.getByTestId('layer-item')).toHaveCount(1);
    });

    await test.step('add a new layer via Add Layer button', async () => {
      await sidebar.getByTestId('add-layer-button').click();
      await expect(sidebar.getByTestId('layer-item')).toHaveCount(2);
    });

    await test.step('newly added layer becomes active', async () => {
      const lastLayer = sidebar.getByTestId('layer-item').last();
      await expect(lastLayer).toHaveClass(/active/);
    });

    await test.step('clicking a layer makes it active', async () => {
      const layers = sidebar.getByTestId('layer-item');
      await layers.first().click();
      await expect(layers.first()).toHaveClass(/active/);
      await expect(layers.last()).not.toHaveClass(/active/);
    });

    await test.step('reorder layers via move up / move down', async () => {
      const layers = sidebar.getByTestId('layer-item');

      // Capture starting names
      const firstName = await layers
        .first()
        .getByTestId('layer-name')
        .textContent();
      const lastName = await layers
        .last()
        .getByTestId('layer-name')
        .textContent();

      // Open the menu on the bottom layer and Move up
      await layers.last().getByTestId('layer-menu-button').click();
      await page.getByTestId('layer-move-up').click();

      await expect(layers.first().getByTestId('layer-name')).toHaveText(
        lastName ?? ''
      );
      await expect(layers.last().getByTestId('layer-name')).toHaveText(
        firstName ?? ''
      );

      // Move down on the new top item to swap back
      await layers.first().getByTestId('layer-menu-button').click();
      await page.getByTestId('layer-move-down').click();

      await expect(layers.first().getByTestId('layer-name')).toHaveText(
        firstName ?? ''
      );
    });

    await test.step('opacity slider exists on the active layer only', async () => {
      // Active layer is currently the last (Layer 2 / "Layer 2")
      const slider = sidebar.getByTestId('layer-opacity');
      await expect(slider).toHaveCount(1);
      await expect(slider).toBeVisible();
      await expect(slider).toHaveAttribute('min', '0');
      await expect(slider).toHaveAttribute('max', '1');
      await expect(slider).toHaveValue('1');

      await slider.evaluate(el => {
        const input = el as HTMLInputElement;
        input.value = '0.4';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await expect(slider).toHaveValue('0.4');
    });

    const layer = page
      .getByTestId('canvas-sidebar')
      .getByTestId('layer-item')
      .first();

    await test.step('toggle visibility off then on', async () => {
      const visibilityButton = layer.getByTestId('layer-visibility');

      await expect(visibilityButton.locator('mat-icon')).toHaveText(
        'visibility'
      );

      await visibilityButton.click();
      await expect(visibilityButton.locator('mat-icon')).toContainText(
        'visibility_off'
      );

      await visibilityButton.click();
      await expect(visibilityButton.locator('mat-icon')).toHaveText(
        'visibility'
      );
    });

    await test.step('toggle lock', async () => {
      const lockButton = layer.getByTestId('layer-lock');

      await expect(lockButton.locator('mat-icon')).toContainText('lock_open');

      await lockButton.click();
      await expect(lockButton.locator('mat-icon')).toHaveText('lock');
    });
  });

  test('toolbar: tool switching, zoom, export, shape submenu, context menu, overflow', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);

    const toolbar = page.getByTestId('canvas-toolbar');
    const sidebar = page.getByTestId('canvas-sidebar');

    await test.step('switch between navigation tools', async () => {
      await expect(toolbar.getByTestId('select-tool')).toHaveClass(/active/);

      await toolbar.getByTestId('pan-tool').click();
      await expect(toolbar.getByTestId('pan-tool')).toHaveClass(/active/);

      await toolbar.getByTestId('rect-select-tool').click();
      await expect(toolbar.getByTestId('rect-select-tool')).toHaveClass(
        /active/
      );
    });

    await test.step('creation tools enabled when a layer exists', async () => {
      await expect(toolbar.getByTestId('pin-tool')).not.toBeDisabled();
      await expect(toolbar.getByTestId('draw-tool')).not.toBeDisabled();
      await expect(toolbar.getByTestId('text-tool')).not.toBeDisabled();

      await toolbar.getByTestId('draw-tool').click();
      await expect(toolbar.getByTestId('draw-tool')).toHaveClass(/active/);

      await toolbar.getByTestId('line-tool').click();
      await expect(toolbar.getByTestId('line-tool')).toHaveClass(/active/);
    });

    await test.step('palette button disabled with no selection', async () => {
      await expect(toolbar.getByTestId('edit-colors-button')).toBeDisabled();
    });

    await test.step('shape submenu opens and selects Ellipse', async () => {
      await toolbar.getByTestId('shape-tool').click();

      await expect(page.getByTestId('shape-ellipse')).toBeVisible();
      await expect(page.getByTestId('shape-rect')).toBeVisible();
      await expect(page.getByTestId('shape-arrow')).toBeVisible();

      await page.getByTestId('shape-ellipse').click();

      await expect(toolbar.getByTestId('shape-tool')).toHaveClass(/active/);
    });

    const zoomLabel = toolbar.getByTestId('zoom-label');

    await test.step('zoom in updates label above 100%', async () => {
      await expect(zoomLabel).toHaveText('100%');

      await toolbar.getByTestId('zoom-in-button').click();

      await expect(zoomLabel).not.toHaveText('100%');
      const text = await zoomLabel.textContent();
      const value = Number.parseInt(text?.replaceAll('%', '') ?? '100', 10);
      expect(value).toBeGreaterThan(100);
    });

    await test.step('clicking zoom label resets to 100%', async () => {
      await zoomLabel.click();
      await expect(zoomLabel).toHaveText('100%');
    });

    await test.step('zoom out updates label below 100%', async () => {
      await toolbar.getByTestId('zoom-out-button').click();

      await expect(zoomLabel).not.toHaveText('100%');
      const text = await zoomLabel.textContent();
      const value = Number.parseInt(text?.replaceAll('%', '') ?? '100', 10);
      expect(value).toBeLessThan(100);

      // Reset before continuing so subsequent steps start from a known state.
      await zoomLabel.click();
      await expect(zoomLabel).toHaveText('100%');
    });

    await test.step('eraser is selectable alongside the other draw tools', async () => {
      await toolbar.getByTestId('eraser-tool').click();
      await expect(toolbar.getByTestId('eraser-tool')).toHaveClass(/active/);
    });

    await test.step('undo and redo start disabled', async () => {
      await expect(toolbar.getByTestId('undo-button')).toBeDisabled();
      await expect(toolbar.getByTestId('redo-button')).toBeDisabled();
    });

    await test.step('stroke colour picker opens', async () => {
      await toolbar.getByTestId('stroke-color-button').click();
      await expect(page.getByTestId('stroke-color-panel')).toBeVisible();
      await expect(page.getByTestId('color-swatches')).toBeVisible();
      await page.keyboard.press('Escape');
    });

    await test.step('brush options expose pressure and smoothing', async () => {
      await toolbar.getByTestId('brush-options-button').click();
      await expect(page.getByTestId('brush-options-panel')).toBeVisible();
      await expect(page.getByTestId('pressure-toggle')).toBeVisible();
      await expect(page.getByTestId('smoothing-slider')).toBeVisible();
      await expect(page.getByTestId('eraser-size-slider')).toBeVisible();
      await page.keyboard.press('Escape');
    });

    await test.step('stroke width presets are offered', async () => {
      await toolbar.getByTestId('stroke-width-button').click();
      await expect(page.getByTestId('stroke-width-panel')).toBeVisible();
      await expect(page.getByTestId('stroke-width-slider')).toBeVisible();
      await page.keyboard.press('Escape');
    });

    await test.step('export menu shows all options', async () => {
      await sidebar.getByTestId('export-menu-button').click();

      await expect(page.getByTestId('export-whole-png')).toBeVisible();
      await expect(page.getByTestId('export-whole-png-2x')).toBeVisible();
      await expect(page.getByTestId('export-whole-svg')).toBeVisible();

      await page.keyboard.press('Escape');
    });

    await test.step('right-click opens context menu with disabled selection actions', async () => {
      const stage = page.getByTestId('canvas-stage');
      await stage.click({ button: 'right' });

      await expect(page.getByTestId('context-cut')).toBeVisible();
      await expect(page.getByTestId('context-copy')).toBeVisible();
      await expect(page.getByTestId('context-paste')).toBeVisible();
      await expect(page.getByTestId('context-delete')).toBeVisible();

      await expect(page.getByTestId('context-cut')).toBeDisabled();
      await expect(page.getByTestId('context-copy')).toBeDisabled();
      await expect(page.getByTestId('context-delete')).toBeDisabled();

      await expect(page.getByTestId('object-bring-to-front')).toHaveCount(0);

      await page.keyboard.press('Escape');
    });

    const chevron = toolbar.getByTestId('toolbar-overflow-button');

    await test.step('no chevron while everything fits', async () => {
      await expect(chevron).toHaveCount(0);
    });

    await test.step('narrowing pushes the zoom group into the menu', async () => {
      await constrainToolbarWidth(page, 420);
      await expect(chevron).toBeVisible();

      // The zoom group leaves the row first; the tools stay.
      await expect(toolbar.locator('[data-toolbar-group="zoom"]')).toBeHidden();
      await expect(
        toolbar.locator('[data-toolbar-group="navigation"]')
      ).toBeVisible();
    });

    await test.step('the menu carries the overflowed controls', async () => {
      await chevron.click();
      await expect(page.getByTestId('overflow-zoom-in')).toBeVisible();

      await page.getByTestId('overflow-zoom-in').click();
      await expect(toolbar.getByTestId('zoom-label')).not.toHaveText('100%');
    });

    await test.step('releasing the constraint restores the row', async () => {
      await releaseToolbarWidth(page);
      await expect(chevron).toHaveCount(0);
      await expect(
        toolbar.locator('[data-toolbar-group="zoom"]')
      ).toBeVisible();
    });
  });

  test('typography and effects: fonts, spacing, shadow, blend, outline', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);
    const toolbar = page.getByTestId('canvas-toolbar');
    const stage = page.getByTestId('canvas-stage');
    const textAt = { x: 300, y: 200 };
    // Inside the text, whose corner is where the page was clicked.
    const insideText = { x: 330, y: 225 };

    await test.step('text takes a shipped font, size and spacing', async () => {
      await toolbar.getByTestId('text-tool').click();
      await stage.click({ position: textAt });

      await page.getByTestId('canvas-text-input').fill('Title');
      await page.getByTestId('canvas-text-font').click();
      await page.getByTestId('canvas-text-font-EB Garamond').click();
      await page.getByTestId('canvas-text-style').click();
      await page.getByTestId('canvas-text-style-bold').click();
      await page.getByTestId('canvas-text-size').fill('64');
      await page.getByTestId('canvas-text-line-height').fill('1.4');
      await page.getByTestId('canvas-text-letter-spacing').fill('3');
      await page.getByTestId('canvas-text-confirm').click();

      await expect(page.getByTestId('object-item')).toHaveCount(1);
    });

    await test.step('double-clicking the text reopens it with those settings', async () => {
      await toolbar.getByTestId('select-tool').click();
      await stage.dblclick({ position: insideText });

      await expect(page.getByTestId('canvas-text-font')).toContainText(
        'EB Garamond'
      );
      await expect(page.getByTestId('canvas-text-style')).toContainText('Bold');
      await expect(page.getByTestId('canvas-text-size')).toHaveValue('64');
      await expect(page.getByTestId('canvas-text-line-height')).toHaveValue(
        '1.4'
      );
      await expect(page.getByTestId('canvas-text-letter-spacing')).toHaveValue(
        '3'
      );
      await page.keyboard.press('Escape');
    });

    await test.step('effects change what is drawn and are kept', async () => {
      // Once it has stopped changing, or a web font arriving late would pass
      // for an effect below.
      let before = await stage.screenshot();
      await expect
        .poll(async () => {
          const latest = await stage.screenshot();
          const settled = latest.equals(before);
          before = latest;
          return settled;
        })
        .toBe(true);

      await stage.click({ button: 'right', position: insideText });
      await page.getByTestId('context-effects').click();
      await page
        .getByTestId('canvas-effects-shadow')
        .getByRole('switch')
        .click();
      await page.getByTestId('canvas-effects-shadow-blur').fill('20');
      await page.getByTestId('canvas-effects-shadow-offset-x').fill('6');
      await page.getByTestId('canvas-effects-shadow-opacity').fill('50');
      await page.getByTestId('canvas-effects-blend').click();
      await page.getByTestId('canvas-effects-blend-multiply').click();
      await page.getByTestId('canvas-effects-outline-width').fill('2');
      await page.getByTestId('canvas-effects-apply').click();
      await expect(page.getByTestId('canvas-effects-apply')).toHaveCount(0);

      await expect
        .poll(async () => (await stage.screenshot()).equals(before))
        .toBe(false);

      await stage.click({ button: 'right', position: insideText });
      await page.getByTestId('context-effects').click();
      await expect(page.getByTestId('canvas-effects-shadow-blur')).toHaveValue(
        '20'
      );
      await expect(
        page.getByTestId('canvas-effects-shadow-offset-x')
      ).toHaveValue('6');
      await expect(
        page.getByTestId('canvas-effects-shadow-opacity')
      ).toHaveValue('50');
      await expect(page.getByTestId('canvas-effects-blend')).toContainText(
        'Multiply'
      );
      await expect(
        page.getByTestId('canvas-effects-outline-width')
      ).toHaveValue('2');
    });

    await test.step('turning the shadow off clears it', async () => {
      await page
        .getByTestId('canvas-effects-shadow')
        .getByRole('switch')
        .click();
      await expect(page.getByTestId('canvas-effects-shadow-blur')).toHaveCount(
        0
      );
      await page.getByTestId('canvas-effects-apply').click();
      await expect(page.getByTestId('canvas-effects-apply')).toHaveCount(0);

      await stage.click({ button: 'right', position: insideText });
      await page.getByTestId('context-effects').click();
      await expect(
        page.getByTestId('canvas-effects-shadow').getByRole('switch')
      ).toHaveAttribute('aria-checked', 'false');
      await page.keyboard.press('Escape');
    });
  });

  test('text windows and clipboard: edit twice, paste on another canvas', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);

    const toolbar = page.getByTestId('canvas-toolbar');
    const objects = page.getByTestId('object-item');
    const stage = page.getByTestId('canvas-stage');
    const textInput = page.getByTestId('canvas-text-input');
    const onText = { position: { x: 310, y: 208 } };

    await test.step('place a text', async () => {
      await toolbar.getByTestId('text-tool').click();
      await stage.click({ position: { x: 300, y: 200 } });
      await expect(textInput).toBeFocused();
      // Typing replaces the sample text
      await page.keyboard.type('Riverrun');
      await expect(textInput).toHaveValue('Riverrun');
      await page.getByTestId('canvas-text-confirm').click();
      await expect(objects).toContainText('Riverrun');
    });

    await test.step('each edit starts from the words of the last one', async () => {
      await toolbar.getByTestId('select-tool').click();
      for (const [shown, typed] of [
        ['Riverrun', 'The Twins'],
        ['The Twins', 'Moat Cailin'],
      ]) {
        await stage.dblclick(onText);
        await expect(textInput).toHaveValue(shown);
        await textInput.fill(typed);
        await page.getByTestId('canvas-text-confirm').click();
        await expect(objects).toContainText(typed);
      }
    });

    await test.step('cut it and paste it on another canvas', async () => {
      await stage.click({ button: 'right', ...onText });
      await page.getByTestId('context-cut').click();
      await expect(objects).toHaveCount(0);

      await page.getByTestId('create-new-element').click();
      await page.getByTestId('element-type-canvas').click();
      await page.getByTestId('element-name-input').fill('Other Canvas');
      await page.getByTestId('create-element-button').click();
      await page.getByTestId('canvas-setup-confirm').click();
      await expect(page.getByTestId('element-Other Canvas')).toBeVisible();
      await expect(objects).toHaveCount(0);

      await stage.click({ button: 'right' });
      await page.getByTestId('context-paste').click();
      await expect(objects).toContainText('Moat Cailin');
    });
  });

  test('text: a large title keeps its words whole, and its side moves the line ends', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);
    const toolbar = page.getByTestId('canvas-toolbar');
    const stage = (await page.getByTestId('canvas-stage').boundingBox())!;
    /** The lines of the title, as an exported file holds them. */
    const lines = async () => {
      const download = page.waitForEvent('download');
      await page.getByTestId('export-menu-button').click();
      await page.getByTestId('export-whole-svg').click();
      const svg = await readFile(await (await download).path(), 'utf8');
      return Array.from(
        svg.matchAll(/<tspan[^>]*>([^<]*)</g),
        ([, line]) => line
      );
    };

    await test.step('place a large title', async () => {
      await toolbar.getByTestId('text-tool').click();
      await page.mouse.click(stage.x + 100, stage.y + 200);
      await page.getByTestId('canvas-text-input').fill('THE LONG ROAD');
      await page.getByTestId('canvas-text-size').fill('100');
      await page.getByTestId('canvas-text-confirm').click();
      await expect(page.getByTestId('object-item')).toHaveCount(1);
      expect(await lines()).toEqual(['THE LONG ROAD']);
    });

    await test.step('drag the handle at its left side', async () => {
      await toolbar.getByTestId('select-tool').click();
      await page.getByTestId('object-item').click();
      const handle = { x: stage.x + 100, y: stage.y + 250 };
      await page.mouse.move(handle.x, handle.y);
      await page.mouse.down();
      await page.mouse.move(handle.x + 150, handle.y, { steps: 5 });
      await page.mouse.up();
      expect(await lines()).toEqual(['THE LONG', 'ROAD']);
    });

    await test.step('one undo gives the line back', async () => {
      await toolbar.getByTestId('undo-button').click();
      expect(await lines()).toEqual(['THE LONG ROAD']);
    });
  });

  test('undo: a whole drag through the colour field is one step', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);
    const toolbar = page.getByTestId('canvas-toolbar');
    const objects = page.getByTestId('object-item');
    const undo = toolbar.getByTestId('undo-button');

    await test.step('draw a shape and select it', async () => {
      await toolbar.getByTestId('shape-tool').click();
      await page.getByTestId('shape-rect').click();
      await page
        .getByTestId('canvas-stage')
        .click({ position: { x: 300, y: 200 } });
      await toolbar.getByTestId('select-tool').click();
      await objects.click();
    });

    await test.step('drag through the field for its outline', async () => {
      await toolbar.getByTestId('stroke-color-button').click();
      await page.getByTestId('custom-color-toggle').click();
      const picker = page.getByTestId('color-picker-input');
      await expect(picker).toBeVisible();
      const { x, y, width, height } = (await picker.boundingBox())!;
      await page.mouse.move(x + width / 4, y + height / 2);
      await page.mouse.down();
      await page.mouse.move(x + width / 1.5, y + height / 1.6, { steps: 20 });
      await page.mouse.up();
      await page.keyboard.press('Escape');
    });

    await test.step('one undo takes back the colour, the next the shape', async () => {
      await undo.click();
      await expect(objects).toHaveCount(1);
      await undo.click();
      await expect(objects).toHaveCount(0);
      await expect(undo).toBeDisabled();
    });
  });

  test('eraser: the road goes, the map under it stays', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);
    const toolbar = page.getByTestId('canvas-toolbar');
    const objects = page.getByTestId('object-item');
    const stage = (await page.getByTestId('canvas-stage').boundingBox())!;
    const middle = {
      x: stage.x + stage.width / 2,
      y: stage.y + stage.height / 2,
    };
    // Reported at both ends only, as when the pointer is fast
    const drag = async (across: number, down: number) => {
      await page.mouse.move(middle.x - across, middle.y - down);
      await page.mouse.down();
      await page.mouse.move(middle.x + across, middle.y + down);
      await page.mouse.up();
    };

    await test.step('draw a road on a picture', async () => {
      await toolbar.getByTestId('add-image-button').click();
      await page
        .getByTestId('insert-image-file-input')
        .setInputFiles(getDemoAssetPath(DEMO_ASSETS.covers.demo1));
      await page.getByTestId('insert-image-apply').click();
      await expect(objects).toHaveCount(1);
      await toolbar.getByTestId('draw-tool').click();
      await drag(100, 0);
      await expect(objects).toHaveCount(2);
    });

    await test.step('wipe across the road', async () => {
      await toolbar.getByTestId('eraser-tool').click();
      await drag(0, 60);
      await expect(objects).toHaveCount(1);
      await drag(60, 60);
      await expect(objects).toHaveCount(1);
    });

    await test.step('a click takes the picture', async () => {
      await page.mouse.click(middle.x, middle.y);
      await expect(objects).toHaveCount(0);
    });

    await test.step('a tap with the pen makes a dot', async () => {
      await toolbar.getByTestId('draw-tool').click();
      await page.mouse.click(middle.x, middle.y);
      await expect(objects).toHaveCount(1);
    });
  });

  test('tools and keys: pan, corners of a region, select all, choosers', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);
    const toolbar = page.getByTestId('canvas-toolbar');
    const objects = page.getByTestId('object-item');
    const stage = (await page.getByTestId('canvas-stage').boundingBox())!;
    const middle = {
      x: stage.x + stage.width / 2,
      y: stage.y + stage.height / 2,
    };
    const drag = async (across: number, down: number) => {
      await page.mouse.move(middle.x, middle.y);
      await page.mouse.down();
      await page.mouse.move(middle.x + across, middle.y + down, { steps: 4 });
      await page.mouse.up();
    };
    const click = (across: number, down: number) =>
      page.mouse.click(middle.x + across, middle.y + down);

    await test.step('Pan leaves the object under the pointer alone', async () => {
      await page.keyboard.press('s');
      await drag(80, 60);
      await expect(objects).toHaveCount(1);
      await page.keyboard.press('h');
      await drag(20, 20);
      // One step back is the shape itself: it was not moved in between.
      await page.keyboard.press('Control+z');
      await expect(objects).toHaveCount(0);
      await page.keyboard.press('Control+Shift+z');
      await expect(objects).toHaveCount(1);
    });

    await test.step('a corner can be taken back, and Space moves the map', async () => {
      await page.keyboard.press('g');
      await click(-100, -100);
      await click(0, -100);
      await click(0, -50);
      await click(100, 100);
      await page.keyboard.press('Control+z');
      await expect(objects).toHaveCount(1);

      await page.keyboard.down('Space');
      await drag(40, 0);
      await page.keyboard.up('Space');
      // The first corner has moved with the map, and three are left to close.
      await click(-60, -100);
      await expect(objects).toHaveCount(2);
    });

    await test.step('Ctrl+A selects the objects, not the text of the page', async () => {
      await page.keyboard.press('Control+a');
      await expect(toolbar.getByTestId('select-tool')).toHaveClass(/active/);
      expect(await page.evaluate(() => String(getSelection()))).toBe('');
      await page.keyboard.press('Delete');
      await expect(objects).toHaveCount(0);
      await page.keyboard.press('Control+z');
      await expect(objects).toHaveCount(2);
    });

    await test.step('Escape closes a chooser and keeps the pen', async () => {
      await toolbar.getByTestId('draw-tool').click();
      await toolbar.getByTestId('stroke-color-button').click();
      await expect(page.getByTestId('stroke-color-panel')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('stroke-color-panel')).toBeHidden();
      await expect(toolbar.getByTestId('draw-tool')).toHaveClass(/active/);
    });

    await test.step('a chooser works with the keyboard alone', async () => {
      const button = toolbar.getByTestId('brush-options-button');
      await button.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('pressure-toggle')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.getByTestId('smoothing-slider')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('brush-options-panel')).toBeHidden();
      await expect(button).toBeFocused();
    });
  });

  test('lock: a shape stays as it is, also when the list picks it', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);
    const objects = page.getByTestId('object-item');
    const lock = page.getByTestId('layer-item').getByTestId('layer-lock');
    const message = page.getByText('What is locked or hidden stays as it is.');
    const stage = (await page.getByTestId('canvas-stage').boundingBox())!;
    const corner = { x: stage.x + 500, y: stage.y + 300 };
    const drag = async (from: { x: number; y: number }) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + 200, from.y + 100, { steps: 5 });
      await page.mouse.up();
    };
    const drawing = async () => {
      const download = page.waitForEvent('download');
      await page.getByTestId('export-menu-button').click();
      await page.getByTestId('export-whole-svg').click();
      return readFile(await (await download).path(), 'utf8');
    };
    let before = '';

    await test.step('draw a shape and lock its layer', async () => {
      await page.keyboard.press('s');
      await drag({ x: corner.x - 200, y: corner.y - 100 });
      await expect(objects).toHaveCount(1);
      before = await drawing();
      await page.keyboard.press('v');
      await lock.click();
    });

    await test.step('it has no handles to pull at', async () => {
      await objects.click();
      await drag(corner);
      expect(await drawing()).toBe(before);
    });

    await test.step('neither the key nor the bin removes it', async () => {
      await page.keyboard.press('Delete');
      await expect(message).toBeVisible();
      await objects.getByTestId('object-delete-button').click();
      await expect(objects).toHaveCount(1);
    });

    await test.step('unlocked, it has them again', async () => {
      await lock.click();
      const cursor = page
        .getByTestId('canvas-stage')
        .locator('.konvajs-content');
      await expect(async () => {
        await page.mouse.move(corner.x + 40, corner.y + 40);
        await page.mouse.move(corner.x, corner.y);
        await expect(cursor).toHaveCSS('cursor', 'nwse-resize', {
          timeout: 200,
        });
      }).toPass();
      await drag(corner);
      expect(await drawing()).not.toBe(before);
      await page.keyboard.press('Delete');
      await expect(objects).toHaveCount(0);
    });
  });

  test('order: the current layer stays, and pins are passed over', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);
    const layers = page.getByTestId('layer-item');
    const objects = page.getByTestId('object-item');
    const stage = page.getByTestId('canvas-stage');

    await test.step('it stays when another layer is deleted', async () => {
      await page.getByTestId('add-layer-button').click();
      await page.getByTestId('add-layer-button').click();
      await expect(layers.nth(2)).toHaveClass(/active/);

      await layers.nth(1).getByTestId('layer-menu-button').click();
      await page.getByTestId('layer-delete').click();
      await page.getByTestId('confirm-delete-button').click();
      await expect(layers).toHaveCount(2);
      await expect(layers.nth(1)).toHaveClass(/active/);
    });

    await test.step('a canvas opens on a layer that can be drawn on', async () => {
      await layers.first().getByTestId('layer-lock').click();
      await page.getByTestId('element-README').click();
      await expect(layers).toHaveCount(0);
      await page.getByTestId('element-My Canvas').click();
      await expect(layers.nth(1)).toHaveClass(/active/);
    });

    await test.step('one step forward is enough to see it', async () => {
      const place = async (tool: string, x: number) => {
        await page.getByTestId('canvas-toolbar').getByTestId(tool).click();
        if (tool === 'shape-tool') await page.getByTestId('shape-rect').click();
        await stage.click({ position: { x, y: 300 } });
        if (tool === 'pin-tool') {
          await page.getByTestId('canvas-pin-confirm').click();
        }
      };
      await place('shape-tool', 300);
      await place('pin-tool', 500);
      await place('pin-tool', 600);
      await place('shape-tool', 340);
      await expect(objects).toHaveCount(2);
      await expect(page.getByTestId('pin-item')).toHaveCount(2);

      await page.getByTestId('select-tool').click();
      await objects.first().click();
      await stage.click({ button: 'right', position: { x: 800, y: 600 } });
      await page.getByTestId('object-bring-forward').click();
      await expect(objects.nth(1)).toHaveClass(/selected/);
    });
  });

  test('undo: the relationship of a linked pin goes and comes back with it', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);
    const toolbar = page.getByTestId('canvas-toolbar');
    const stage = page.getByTestId('canvas-stage');
    const pins = page.getByTestId('canvas-sidebar').getByTestId('pin-item');

    /** Looks at Bree's page for the canvas, and goes back to the canvas. */
    const expectOneRelationship = async () => {
      await page.getByTestId('element-Bree').click();
      await page.getByTestId('nav-relationships').click();
      await expect(
        page.getByTestId('relationship-item').filter({ hasText: 'My Canvas' })
      ).toHaveCount(1);
      await page.getByTestId('element-My Canvas').click();
      await expect(page.getByTestId('canvas-container')).toBeVisible();
      await expect(pins).toHaveCount(1);
    };

    await test.step('place a pin that is linked to a character', async () => {
      await page.getByTestId('create-new-element').click();
      await page.getByTestId('element-type-character-v1').click();
      await page.getByTestId('element-name-input').fill('Bree');
      await page.getByTestId('create-element-button').click();
      await page.getByTestId('element-My Canvas').click();

      await toolbar.getByTestId('pin-tool').click();
      await stage.click({ position: { x: 400, y: 300 } });
      await page.getByTestId('canvas-pin-link-element').click();
      await page
        .getByTestId('element-picker-item')
        .filter({ hasText: 'Bree' })
        .click();
      await page.getByTestId('element-picker-confirm').click();
      await page.getByTestId('canvas-pin-confirm').click();
      await expect(pins).toHaveCount(1);
    });

    await test.step('a deleted pin comes back with its relationship', async () => {
      await toolbar.getByTestId('select-tool').click();
      await stage.click({ position: { x: 400, y: 300 } });
      await expect(stage).toHaveCSS('cursor', 'pointer');
      await page.keyboard.press('Delete');
      await expect(pins).toHaveCount(0);
      await expect(stage).not.toHaveCSS('cursor', 'pointer');
      await page.keyboard.press('Control+z');
      await expect(pins).toHaveCount(1);

      await expectOneRelationship();
    });

    await test.step('a copy that is undone takes its relationship along', async () => {
      await toolbar.getByTestId('select-tool').click();
      await stage.click({ position: { x: 400, y: 300 } });
      await page.keyboard.press('Control+d');
      await expect(pins).toHaveCount(2);
      await page.keyboard.press('Control+z');
      await expect(pins).toHaveCount(1);

      await expectOneRelationship();
    });
  });

  test('interactive maps: map preset, linked pins, and regions', async ({
    localPageWithProject: page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await openProjectFromGrid(page);
    await page.waitForURL(/\/.+\/.+/);

    await test.step('create a document to link a pin to', async () => {
      await page.getByTestId('create-new-element').click();
      await page.getByTestId('element-type-item').click();
      const nameInput = page.getByTestId('element-name-input');
      await nameInput.waitFor({ state: 'visible' });
      await nameInput.fill('Pin Target');
      await page.getByTestId('create-element-button').click();
      await expect(page.getByTestId('element-Pin Target')).toBeVisible();
    });

    await test.step('create a map via the Map preset', async () => {
      await page.getByTestId('create-new-element').click();
      await page.getByTestId('element-type-map').click();
      const nameInput = page.getByTestId('element-name-input');
      await nameInput.waitFor({ state: 'visible' });
      await nameInput.fill('World Map');
      await page.getByTestId('create-element-button').click();
      // A canvas is set up (size + page colours) before it is created.
      await page.getByTestId('canvas-setup-confirm').click();
      await expect(page.getByTestId('element-World Map')).toBeVisible();
      await expect(page.getByTestId('canvas-container')).toBeVisible();
    });

    const toolbar = page.getByTestId('canvas-toolbar');
    const sidebar = page.getByTestId('canvas-sidebar');

    await test.step('map preset seeds a Base map layer', async () => {
      await expect(
        sidebar.getByTestId('layer-name').filter({ hasText: 'Base map' })
      ).toBeVisible();
    });

    await test.step('layer menu offers Add background image', async () => {
      await sidebar
        .getByTestId('layer-item')
        .first()
        .getByTestId('layer-menu-button')
        .click();
      await expect(page.getByTestId('layer-add-background')).toBeVisible();
      await page.keyboard.press('Escape');
    });

    await test.step('place a pin linked to the document', async () => {
      await toolbar.getByTestId('pin-tool').click();
      await page
        .getByTestId('canvas-stage')
        .click({ position: { x: 400, y: 300 } });

      const labelInput = page.getByTestId('canvas-pin-label-input');
      await labelInput.waitFor({ state: 'visible' });
      await labelInput.clear();
      await labelInput.fill('Target Pin');

      await page.getByTestId('canvas-pin-link-element').click();
      await page
        .getByTestId('element-picker-item')
        .filter({ hasText: 'Pin Target' })
        .click();
      await page.getByTestId('element-picker-confirm').click();
      await page.getByTestId('canvas-pin-confirm').click();

      await expect(
        sidebar.getByTestId('pin-item').filter({ hasText: 'Target Pin' })
      ).toBeVisible();
    });

    await test.step('double-click on the pin opens the linked document', async () => {
      await toolbar.getByTestId('select-tool').click();
      await page
        .getByTestId('canvas-stage')
        .dblclick({ position: { x: 400, y: 300 } });
      await page.waitForURL(/document\/.+/);
    });

    await test.step('return to the map with editing tools intact', async () => {
      await page.getByTestId('element-World Map').click();
      await expect(page.getByTestId('canvas-container')).toBeVisible();
      await expect(
        toolbar.locator('[data-toolbar-group="drawing"]')
      ).toBeVisible();
      await expect(sidebar.getByTestId('add-layer-button')).toBeVisible();
    });

    await test.step('pins live in their own sidebar section', async () => {
      await expect(sidebar.getByTestId('pins-header')).toBeVisible();
      await expect(
        sidebar.getByTestId('pin-item').filter({ hasText: 'Target Pin' })
      ).toBeVisible();
      await expect(sidebar.getByTestId('objects-empty')).toBeVisible();
    });

    await test.step('pin outlives layer visibility', async () => {
      // Hide the only artwork layer — the pin is an annotation and stays.
      await sidebar.getByTestId('layer-visibility').first().click();

      await page
        .getByTestId('canvas-stage')
        .dblclick({ position: { x: 400, y: 300 } });
      await page.waitForURL(/document\/.+/);

      await page.getByTestId('element-World Map').click();
      await expect(page.getByTestId('canvas-container')).toBeVisible();
      await sidebar.getByTestId('layer-visibility').first().click();
    });

    await test.step('link a shape to an element (region)', async () => {
      // Fill on, so the shape interior is clickable.
      await toolbar.getByTestId('fill-color-button').click();
      await page.getByTestId('fill-toggle').click();
      await page.keyboard.press('Escape');

      // Pick Rectangle from the shape submenu — this both closes the menu
      // and leaves the shape tool active (Escape would reset the tool).
      await toolbar.getByTestId('shape-tool').click();
      await page.getByTestId('shape-rect').click();
      await page
        .getByTestId('canvas-stage')
        .click({ position: { x: 200, y: 150 } });

      await toolbar.getByTestId('select-tool').click();
      await page
        .getByTestId('canvas-stage')
        .click({ button: 'right', position: { x: 200, y: 150 } });
      await page.getByTestId('link-shape-element').click();
      await page
        .getByTestId('element-picker-item')
        .filter({ hasText: 'Pin Target' })
        .click();
      await page.getByTestId('element-picker-confirm').click();
    });

    await test.step('double-clicking the region opens the element', async () => {
      await page
        .getByTestId('canvas-stage')
        .dblclick({ position: { x: 200, y: 150 } });
      await page.waitForURL(/document\/.+/);

      await page.getByTestId('element-World Map').click();
      await expect(page.getByTestId('canvas-container')).toBeVisible();
    });

    await test.step('trace a closed loop with the region pen', async () => {
      await page.getByTestId('polygon-tool').click();
      const stage = page.getByTestId('canvas-stage');
      await stage.click({ position: { x: 500, y: 120 } });
      await stage.click({ position: { x: 620, y: 140 } });
      await stage.click({ position: { x: 600, y: 240 } });
      await stage.click({ position: { x: 480, y: 220 } });
      // Double-click closes the loop.
      await stage.dblclick({ position: { x: 480, y: 220 } });

      await expect(
        sidebar.getByTestId('object-item').filter({ hasText: 'Region' })
      ).toBeVisible();

      await toolbar.getByTestId('select-tool').click();
    });

    await test.step('unlink the region via the context menu', async () => {
      await page
        .getByTestId('canvas-stage')
        .click({ button: 'right', position: { x: 200, y: 150 } });
      await page.getByTestId('unlink-shape-element').click();

      await page
        .getByTestId('canvas-stage')
        .click({ button: 'right', position: { x: 200, y: 150 } });
      await expect(page.getByTestId('link-shape-element')).toBeVisible();
      await page.keyboard.press('Escape');
    });
  });

  test('frames: canvas size, crop frames, export and cover', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);

    const sidebar = page.getByTestId('canvas-sidebar');
    const frameItems = sidebar.getByTestId('frame-item');

    await test.step('frames section starts empty', async () => {
      await expect(sidebar.getByTestId('frames-header')).toBeVisible();
      await expect(sidebar.getByTestId('frames-empty')).toBeVisible();
    });

    await test.step('add the canvas size', async () => {
      await sidebar.getByTestId('add-frame-button').click();
      await page.getByTestId('frame-set-canvas-size').click();

      await expect(frameItems).toHaveCount(1);
      await expect(frameItems.first().getByTestId('frame-name')).toHaveText(
        'Canvas'
      );
      // Only one canvas size allowed — the menu entry is now disabled.
      await sidebar.getByTestId('add-frame-button').click();
      await expect(page.getByTestId('frame-set-canvas-size')).toBeDisabled();
      await page.keyboard.press('Escape');
    });

    await test.step('add a Cover crop frame from the presets', async () => {
      await sidebar.getByTestId('add-frame-button').click();
      await page.getByTestId('frame-preset-cover').click();

      await expect(frameItems).toHaveCount(2);
      await expect(
        sidebar.getByTestId('frame-name').filter({ hasText: 'Cover' })
      ).toBeVisible();
    });

    await test.step('edit frame name and dimensions via the dialog', async () => {
      const coverRow = frameItems.filter({ hasText: 'Cover' });
      await coverRow.getByTestId('frame-menu').click();
      await page.getByTestId('frame-edit-dimensions').click();

      const nameField = page.getByTestId('frame-custom-name');
      await expect(nameField).toBeVisible();
      await nameField.clear();
      await nameField.fill('Book Cover');
      await page.getByTestId('frame-custom-width').clear();
      await page.getByTestId('frame-custom-width').fill('500');
      await page.getByTestId('frame-custom-confirm').click();
      await expect(nameField).not.toBeVisible();

      const renamed = frameItems.filter({ hasText: 'Book Cover' });
      await expect(renamed).toHaveCount(1);
      await expect(renamed).toContainText('500×1600');
    });

    await test.step('toggle a frame border off and on', async () => {
      const row = frameItems.first();
      const eye = row.getByTestId('frame-visibility');
      await expect(eye.locator('mat-icon')).toHaveText('visibility');
      await eye.click();
      await expect(eye.locator('mat-icon')).toContainText('visibility_off');
      await eye.click();
      await expect(eye.locator('mat-icon')).toHaveText('visibility');
    });

    await test.step('export a frame as PNG downloads a file', async () => {
      const row = frameItems.filter({ hasText: 'Book Cover' });
      await row.getByTestId('frame-menu').click();

      const downloadPromise = page.waitForEvent('download');
      await page.getByTestId('frame-export-png').click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe('Book Cover.png');
    });

    await test.step('export menu offers whole area and per-frame entries', async () => {
      await sidebar.getByTestId('export-menu-button').click();
      await expect(page.getByTestId('export-whole-png')).toBeVisible();
      await expect(page.getByTestId('export-frame-item')).toHaveCount(2);

      // Open the Book Cover frame's submenu and download its PNG.
      await page
        .getByTestId('export-frame-item')
        .filter({ hasText: 'Book Cover' })
        .click();
      const downloadPromise = page.waitForEvent('download');
      await page.getByTestId('export-frame-png').click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe('Book Cover.png');
    });

    await test.step('set a frame as the project cover', async () => {
      const row = frameItems.filter({ hasText: 'Book Cover' });
      await row.getByTestId('frame-menu').click();
      await page.getByTestId('frame-set-cover').click();

      // No existing cover, so no confirmation dialog — straight to success.
      await expect(page.getByText('Project cover updated')).toBeVisible({
        timeout: 10_000,
      });
    });

    await test.step('link a frame as the live cover and unlink it again', async () => {
      const row = frameItems.filter({ hasText: 'Book Cover' });
      await row.getByTestId('frame-menu').click();
      await page.getByTestId('frame-link-cover').click();

      // A cover already exists (set above), so linking asks first.
      await page.getByTestId('confirm-delete-button').click();
      await expect(page.getByText(/Live cover linked/)).toBeVisible({
        timeout: 10_000,
      });
      await expect(row.getByTestId('frame-cover-badge')).toBeVisible();

      // The linked frame's menu swaps the link entry for an unlink entry.
      await row.getByTestId('frame-menu').click();
      await expect(page.getByTestId('frame-link-cover')).toHaveCount(0);
      await page.getByTestId('frame-unlink-cover').click();
      await expect(page.getByText(/Live cover unlinked/)).toBeVisible();
      await expect(row.getByTestId('frame-cover-badge')).toHaveCount(0);
    });
  });

  test('a frame exported as SVG holds only the part of an image it shows', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);
    const sidebar = page.getByTestId('canvas-sidebar');

    await test.step('add a red image with a blue middle', async () => {
      const base64 = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 1200;
        canvas.height = 900;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#ff0000';
        context.fillRect(0, 0, 1200, 900);
        context.fillStyle = '#0000ff';
        context.fillRect(300, 150, 600, 600);
        return canvas.toDataURL('image/png').split(',')[1];
      });
      await sidebar.getByTestId('layer-menu-button').first().click();
      await page.getByTestId('layer-add-background').click();
      await page.getByTestId('insert-image-file-input').setInputFiles({
        name: 'map.png',
        mimeType: 'image/png',
        buffer: Buffer.from(base64, 'base64'),
      });
      await page.getByTestId('insert-image-apply').click();
      await expect(sidebar.getByTestId('object-item')).toHaveCount(1);
    });

    await test.step('add a small frame in the middle', async () => {
      await sidebar.getByTestId('add-frame-button').click();
      await page.getByTestId('frame-preset-custom').click();
      await page.getByTestId('frame-custom-width').fill('200');
      await page.getByTestId('frame-custom-height').fill('100');
      await page.getByTestId('frame-custom-confirm').click();
      await expect(sidebar.getByTestId('frame-item')).toHaveCount(1);
    });

    await test.step('its SVG has the blue middle and no red', async () => {
      await sidebar.getByTestId('frame-menu').click();
      const downloadPromise = page.waitForEvent('download');
      await page.getByTestId('frame-export-svg').click();
      const svg = await readFile(await (await downloadPromise).path(), 'utf8');
      const hrefs = [...svg.matchAll(/href="(data:image[^"]+)"/g)];
      expect(hrefs).toHaveLength(1);

      const embedded = await page.evaluate(async href => {
        const picture = new Image();
        picture.src = href;
        await picture.decode();
        const canvas = document.createElement('canvas');
        canvas.width = picture.naturalWidth;
        canvas.height = picture.naturalHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(picture, 0, 0);
        const { data } = context.getImageData(
          0,
          0,
          canvas.width,
          canvas.height
        );
        let red = 0;
        let blue = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] > 128) red++;
          if (data[i + 2] > 128) blue++;
        }
        return { red, blue, width: canvas.width, height: canvas.height };
      }, hrefs[0][1]);
      expect(embedded.red).toBe(0);
      expect(embedded.blue).toBeGreaterThan(0);
      // The frame's 200×100, and a pixel to spare on each side
      const scale = Number(/scale\(([\d.]+)/.exec(svg)?.[1] ?? 1);
      expect(embedded.width).toBeLessThanOrEqual(Math.ceil(200 / scale) + 3);
      expect(embedded.height).toBeLessThanOrEqual(Math.ceil(100 / scale) + 3);
    });
  });

  test('guided tour and phone layout', async ({
    localPageWithProject: page,
  }) => {
    await createCanvasAndOpen(page);

    await test.step('help button starts the canvas tour', async () => {
      await page.getByTestId('canvas-tour-button').first().click();
      await expect(page.getByTestId('tutorial-card')).toBeVisible();
      await page.getByTestId('tutorial-close-button').click();
      await expect(page.getByTestId('tutorial-card')).toHaveCount(0);
    });

    await test.step('phone width tucks the sidebar into a drawer', async () => {
      await page.setViewportSize({ width: 390, height: 800 });
      await page.reload();
      await expect(page.getByTestId('canvas-container')).toBeVisible();
      await expect(page.getByTestId('canvas-sidebar')).toHaveCount(0);

      await page.getByTestId('sidebar-expand-button').click();
      await expect(page.getByTestId('canvas-sidebar')).toBeVisible();
      await expect(page.getByTestId('sidebar-scrim')).toBeVisible();

      // The drawer covers the left 300px; tap the exposed stage side.
      await page
        .getByTestId('sidebar-scrim')
        .click({ position: { x: 370, y: 400 } });
      await expect(page.getByTestId('canvas-sidebar')).toHaveCount(0);
    });

    await test.step('a small phone shows the picker for an own colour', async () => {
      await page.setViewportSize({ width: 360, height: 560 });
      await page.getByTestId('toolbar-overflow-button').click();
      await page.getByTestId('overflow-stroke-color').click();
      const panel = page.getByTestId('stroke-color-panel');
      const picker = panel.getByTestId('custom-color-picker');
      await panel.getByTestId('custom-color-toggle').click();
      await expect(picker).toContainText('#333333');
      await expect(picker).toBeInViewport({ ratio: 1 });
      // A press among the shades
      await picker.click({ position: { x: 200, y: 180 } });
      await expect(picker).not.toContainText('#333333');
    });
  });

  test.describe('on a touch screen', () => {
    test.use({ hasTouch: true });

    test('a tap counts once, and two fingers only zoom', async ({
      localPageWithProject: page,
    }) => {
      await createCanvasAndOpen(page);
      const stage = (await page.getByTestId('canvas-stage').boundingBox())!;
      const at = (x: number, y: number) => ({
        x: stage.x + x,
        y: stage.y + y,
      });
      const objects = page.getByTestId('object-item');
      const zoom = page.getByTestId('zoom-label');
      const finger = await Finger.on(page);
      const zoomIn = async () => {
        await expect(zoom).toHaveText('100%');
        await finger.pinch(
          [at(500, 300), at(620, 300)],
          [at(380, 300), at(740, 300)]
        );
        await expect(zoom).toContainText(/2\d\d%/);
      };

      await test.step('the window for a new pin stays open', async () => {
        await page.getByTestId('pin-tool').click();
        await finger.tap(at(200, 500));
        await page.getByTestId('canvas-pin-label-input').fill('Harbour');
        await page.getByTestId('canvas-pin-confirm').click();
        await expect(page.getByTestId('pin-item')).toHaveCount(1);
      });

      await test.step('a tap makes one shape, two fingers make none', async () => {
        await page.getByTestId('shape-tool').click();
        await page.getByTestId('shape-rect').click();
        await expect(page.locator('.cdk-overlay-backdrop')).toHaveCount(0);
        await zoomIn();
        await zoom.click();
        await finger.tap(at(300, 200));
        await expect(objects).toHaveCount(1);
      });

      await test.step('the row says that its end deletes the shape', async () => {
        await expect(objects.getByTestId('object-delete-button')).toHaveCSS(
          'opacity',
          '1'
        );
      });

      await test.step('a region keeps the corners it has', async () => {
        await page.getByTestId('polygon-tool').click();
        for (const corner of [at(500, 100), at(700, 150), at(650, 300)]) {
          await finger.tap(corner);
        }
        await zoomIn();
        await expect(objects).toHaveCount(1);
        // Tapping the last corner a second time closes the outline.
        await finger.tap(at(300, 400));
        await finger.tap(at(300, 400));
        await expect(objects).toHaveCount(2);
        await zoom.click();
      });

      await test.step('the select tool zooms as well', async () => {
        await page.getByTestId('select-tool').click();
        await zoomIn();
      });
    });

    test('the menu acts on every selected object', async ({
      localPageWithProject: page,
    }) => {
      await createCanvasAndOpen(page);
      const stage = await page.getByTestId('canvas-stage').boundingBox();
      const objects = page.getByTestId('object-item');
      const selected = page.locator('[aria-current][data-testid=object-item]');
      const at = (x: number, y: number) => ({
        x: stage!.x + x,
        y: stage!.y + y,
      });
      const drag = async (from: [number, number], to: [number, number]) => {
        const [start, end] = [at(...from), at(...to)];
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: 5 });
        await page.mouse.up();
      };
      const selectAll = async (count: number) => {
        await page.getByTestId('rect-select-tool').click();
        await drag([200, 100], [1000, 500]);
        await expect(selected).toHaveCount(count);
      };
      // Its left line: the shapes aren't filled, and the handles of the
      // selection sit on the upper one.
      const onTheSecond = at(500, 250);

      for (const [index, x] of [300, 500, 700].entries()) {
        await page.getByTestId('shape-tool').click();
        await page.getByTestId('shape-rect').click();
        await expect(page.locator('.cdk-overlay-backdrop')).toHaveCount(0);
        await drag([x, 200], [x + 100, 300]);
        await expect(objects).toHaveCount(index + 1);
      }

      await test.step('opened by a finger, which is lifted afterwards', async () => {
        await selectAll(3);
        const duplicate = page.getByTestId('context-duplicate');
        const finger = await Finger.on(page);
        await finger.hold(onTheSecond, () => expect(duplicate).toBeVisible());

        const menu = await page.getByRole('menu').boundingBox();
        expect(Math.abs(menu!.x - onTheSecond.x)).toBeLessThan(10);
        await duplicate.click();
        await expect(objects).toHaveCount(6);
      });

      await test.step('opened by the right button, on Windows', async () => {
        await selectAll(6);
        // Windows asks for the menu when the button is released, after the
        // click, and the systems these tests run on when it is pressed.
        await page.evaluate(() => {
          const askAgain = ({ target, clientX, clientY }: MouseEvent) =>
            setTimeout(() =>
              target?.dispatchEvent(
                new MouseEvent('contextmenu', {
                  bubbles: true,
                  clientX,
                  clientY,
                })
              )
            );
          addEventListener(
            'contextmenu',
            event => {
              if (!event.isTrusted) return;
              event.preventDefault();
              event.stopPropagation();
            },
            { capture: true }
          );
          addEventListener('mouseup', askAgain, { once: true });
        });
        await page.mouse.click(onTheSecond.x, onTheSecond.y, {
          button: 'right',
        });
        await page.getByTestId('context-delete').click();
        await expect(objects).toHaveCount(0);
      });
    });
  });
});
