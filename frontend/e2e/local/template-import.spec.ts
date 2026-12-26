/**
 * Template Import Tests - Local Mode
 *
 * Tests that verify worldbuilding data is properly imported when creating
 * a project from a template (e.g., worldbuilding-demo).
 *
 * These tests specifically verify the fix for cross-project data collisions,
 * proper IndexedDB persistence timing, and relationship import.
 *
 * Consolidated from 8 individual tests into grouped tests using
 * `test.step()`. Tests A and B reuse a single demo-template project so we
 * only pay the project-creation cost once per group; test C deliberately
 * creates two projects to verify no cross-project data collision.
 */
import { type Page } from '@playwright/test';

import {
  createProjectWithTwoSteps,
  openProjectFromGrid,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

/**
 * Expand a folder in the project tree by clicking its chevron button.
 * Idempotent in the sense that re-expanding an already-open folder is OK.
 */
async function expandTreeFolder(page: Page, folderName: string): Promise<void> {
  const folder = page.getByRole('treeitem', { name: folderName });
  await expect(folder).toBeVisible();
  await folder.locator('button').first().click();
}

/**
 * Click a tree element by its visible name.
 */
async function openTreeElement(page: Page, elementName: string): Promise<void> {
  const el = page.getByRole('treeitem', { name: elementName });
  await expect(el).toBeVisible();
  await el.click();
}

test.describe('Template Worldbuilding Import', () => {
  test('template documents keep their bold text', async ({
    localPage: page,
  }) => {
    await createProjectWithTwoSteps(
      page,
      'Formatting Project',
      'formatting',
      'Testing text formatting import'
    );
    await page.waitForURL(/\/testuser\/formatting/);

    await page.getByTestId('element-README').click();
    await expect(page.getByTestId('document-editor')).toBeVisible();
    // The README names each element type in bold
    await expect(
      page.locator('.ProseMirror strong', { hasText: 'Character' }).first()
    ).toBeVisible();
  });

  test('demo template imports element data: characters, location, tags, descriptions', async ({
    localPage: page,
  }) => {
    await createProjectWithTwoSteps(
      page,
      'Element Data Project',
      'element-data',
      'Testing element data import',
      'worldbuilding-demo'
    );
    await page.waitForURL(/\/testuser\/element-data/);
    await expect(page.getByTestId('project-tree')).toBeVisible();

    await test.step('Elara character has imported Full Name and Species', async () => {
      await expandTreeFolder(page, 'Characters');
      await openTreeElement(page, 'Elara Nightwhisper');
      await page.getByTestId('nav-basic').click();

      const fullNameField = page.getByLabel('Full Name');
      await expect(fullNameField).toBeVisible();
      await expect(fullNameField).toHaveValue('Elara Nightwhisper');

      await expect(
        page.getByTestId('field-species').locator('input')
      ).toHaveValue('Half-Elf');
    });

    await test.step('Elara has her date of birth, in a nested field', async () => {
      const backgroundTab = page
        .getByTestId('nav-background')
        .or(page.getByTestId('accordion-background'));
      await expect(backgroundTab).toBeVisible();
      await backgroundTab.click();

      const dateField = page.getByTestId('field-background.dateOfBirth');
      await expect(dateField).toBeVisible();
      await expect(dateField.locator('input')).toHaveValue('1198-5-12');
    });

    await test.step('multiple characters each have unique imported data', async () => {
      const characters = ['Theron Blackwood', 'Mira Stonehart'];
      for (const name of characters) {
        await openTreeElement(page, name);
        await page.getByTestId('nav-basic').click();
        const fullNameField = page.getByLabel('Full Name');
        await expect(fullNameField).toBeVisible();
        await expect(fullNameField).toHaveValue(name);
      }
    });

    await test.step('Silverhollow location has Name and Population imported', async () => {
      await expandTreeFolder(page, 'Locations');
      await openTreeElement(page, 'Silverhollow');
      await page.getByTestId('nav-basic').click();

      await expect(
        page.getByRole('textbox', { name: 'Location Name' })
      ).toHaveValue('Silverhollow');
      await expect(page.getByLabel('Population')).toHaveValue('~3,000');
    });

    await test.step('its map fits the little room on an upright tablet', async () => {
      const desktop = page.viewportSize()!;
      await page.setViewportSize({ width: 768, height: 1024 });
      await page.getByTestId('nav-map').click();
      await expect(page.getByTestId('canvas-tab-editor')).toBeVisible();
      await expect(page.getByTestId('layer-item')).toHaveCount(0);
      const zoom = page.getByTestId('zoom-label').first();
      await expect(zoom).toHaveText(/^\s*[1-9]\d?%\s*$/);
      const stage = await page.getByTestId('canvas-stage').boundingBox();
      expect(stage?.width).toBeGreaterThan(150);
      await page.getByTestId('nav-identity').click();
      await page.setViewportSize(desktop);
    });

    await test.step('Silverhollow has a map with its pins', async () => {
      await page.getByTestId('nav-map').click();
      await expect(page.getByTestId('canvas-tab-editor')).toBeVisible();
      await expect(
        page.getByTestId('layer-item').filter({ hasText: 'Places' })
      ).toBeVisible();
      await expect(page.getByTestId('wb-content')).toContainText(
        'Stonehart Forge'
      );
    });

    await test.step('Elara has a backstory that links to places', async () => {
      await openTreeElement(page, 'Elara Nightwhisper');
      await page.getByTestId('nav-backstory').click();
      const prose = page
        .getByTestId('prose-tab-editor')
        .locator('.ProseMirror');
      await expect(prose).toContainText('Library of Moonveil');
      await expect(
        prose.getByText('Cloudspire Academy', { exact: true })
      ).toBeVisible();
      await page.getByTestId('nav-identity').click();
    });

    await test.step('Elara identity panel has imported description and tags', async () => {
      await openTreeElement(page, 'Elara Nightwhisper');

      const descriptionField = page
        .getByTestId('identity-panel')
        .locator('textarea[placeholder*="description"]');
      await expect(descriptionField).toBeVisible();
      await expect(descriptionField).toHaveValue(/brilliant half-elf scholar/);

      const tagGrid = page.getByTestId('identity-panel').getByRole('grid');
      await expect(tagGrid).toBeVisible();
      await expect(
        tagGrid.locator('[role="gridcell"]').filter({ hasText: 'Protagonist' })
      ).toBeVisible();
      await expect(
        tagGrid.locator('[role="gridcell"]').filter({ hasText: 'Complete' })
      ).toBeVisible();
    });
  });

  test('demo template imports relationships, backlinks, and renders authored timeline', async ({
    localPage: page,
  }) => {
    await createProjectWithTwoSteps(
      page,
      'Relationships Backlinks Project',
      'rel-backlinks',
      'Testing relationships, backlinks and timeline',
      'worldbuilding-demo'
    );
    await page.waitForURL(/\/testuser\/rel-backlinks/);
    await expect(page.getByTestId('project-tree')).toBeVisible();

    await test.step('Elara meta panel shows imported relationship type panels', async () => {
      await expandTreeFolder(page, 'Characters');

      // Seeded parents must be visible in the element tree: the tree walks
      // elements as a pre-order list, so imported entries must sit inside
      // their parent folder's block (regression: appended entries vanished).
      await expect(
        page.getByTestId('element-Lirael Nightwhisper')
      ).toBeVisible();
      await expect(page.getByTestId('element-Marcus Webb')).toBeVisible();

      await openTreeElement(page, 'Elara Nightwhisper');
      await page.getByTestId('nav-relationships').click();

      const relationshipPanels = page.locator(
        '[data-testid="relationship-type-panel"]'
      );
      await expect(relationshipPanels.first()).toBeVisible();
      await expect(page.getByTestId('add-relationship-button')).toBeVisible();
    });

    await test.step('seeded relationship fields render parent cards on Elara', async () => {
      // Elara's imported Family tab links her parents via relationship
      // fields; both cards must resolve from the seeded relationships.
      const familyTab = page
        .getByTestId('nav-family')
        .or(page.getByTestId('accordion-family'));
      await expect(familyTab).toBeVisible();
      await familyTab.click();

      const motherField = page.getByTestId('relationship-field-mother');
      const fatherField = page.getByTestId('relationship-field-father');
      await expect(motherField).toBeVisible();
      await expect(fatherField).toBeVisible();
      await expect(motherField.getByTestId('rel-name')).toHaveText(
        'Lirael Nightwhisper'
      );
      await expect(fatherField.getByTestId('rel-name')).toHaveText(
        'Marcus Webb'
      );

      // Single-valued fields with a link show the change affordance.
      await expect(motherField.getByTestId('rel-change')).toBeVisible();

      // Return to the relationships section so the meta-panel steps below
      // keep working (the panel renders only for that section).
      await page.getByTestId('nav-relationships').click();
    });

    await test.step('Elara References panel lists template backlinks', async () => {
      const metaPanel = page.getByTestId('meta-panel');
      await expect(metaPanel).toBeVisible();

      await expect(metaPanel.getByText('References')).toBeVisible();
      await expect(metaPanel.getByText('README')).toBeVisible();
      await expect(metaPanel.getByText('The Moonveil Accord')).toBeVisible();
    });

    await test.step('Moonveil Chronicle timeline renders without setup overlay', async () => {
      // Regression: the demo's Moonveil Reckoning time system must persist
      // on project creation, otherwise the timeline gets stuck on the
      // setup overlay instead of rendering authored events/eras.
      await expandTreeFolder(page, 'Chronicles');
      await openTreeElement(page, 'Moonveil Chronicle');

      await expect(page.getByTestId('timeline-canvas')).toBeVisible();
      await expect(page.getByTestId('timeline-setup')).toHaveCount(0);
      await expect(
        page.locator('[data-testid^="timeline-event-body-"]').first()
      ).toBeVisible();
    });
  });

  test('two projects from the same template have isolated worldbuilding data', async ({
    localPage: page,
  }) => {
    // Project A
    await createProjectWithTwoSteps(
      page,
      'Project A',
      'project-a',
      'First project',
      'worldbuilding-demo'
    );
    await page.waitForURL(/\/testuser\/project-a/);
    await expect(page.getByTestId('project-tree')).toBeVisible();

    // Project B — go via the create-project page directly (no kebab nav).
    await page.goto('/create-project');
    const templateDemo = page.getByTestId('template-worldbuilding-demo');
    await page.getByTestId('template-group-worldbuilding').click();
    await expect(templateDemo).toBeVisible();
    await templateDemo.click();
    await page.getByRole('button', { name: /next/i }).click();

    await expect(page.getByTestId('project-title-input')).toBeVisible();
    await page.getByTestId('project-title-input').fill('Project B');
    await page.getByTestId('project-slug-input').fill('project-b');
    await page.getByTestId('project-description-input').fill('Second project');
    await page.getByTestId('create-project-button').click();
    await page.waitForURL(/\/testuser\/project-b/);
    await expect(page.getByTestId('project-tree')).toBeVisible();

    await test.step('Project B has its own correctly-imported Elara data', async () => {
      await expandTreeFolder(page, 'Characters');
      await openTreeElement(page, 'Elara Nightwhisper');
      await page.getByTestId('nav-basic').click();

      const fullNameField = page.getByLabel('Full Name');
      await expect(fullNameField).toBeVisible();
      await expect(fullNameField).toHaveValue('Elara Nightwhisper');
    });

    await test.step('Project A still has its own intact Elara data', async () => {
      await page.goto('/');
      const projectACard = page
        .getByTestId('project-card')
        .filter({ hasText: 'Project A' })
        .first();
      await expect(projectACard).toBeVisible();
      await openProjectFromGrid(page, projectACard);

      await page.waitForURL(/\/testuser\/project-a/);
      await expect(page.getByTestId('project-tree')).toBeVisible();

      await expandTreeFolder(page, 'Characters');
      await openTreeElement(page, 'Elara Nightwhisper');
      await page.getByTestId('nav-basic').click();

      const fullNameField = page.getByLabel('Full Name');
      await expect(fullNameField).toBeVisible();
      await expect(fullNameField).toHaveValue('Elara Nightwhisper');
    });
  });
});
