/**
 * Project Import/Export Tests - Local Mode
 *
 * Tests that verify project export and import functionality
 * works correctly in pure local mode without any server connection.
 *
 * The first test has it all in one, so the project is only created and exported
 * once: the archive, the import dialog's checks, then the import itself.
 */
import { type Page } from '@playwright/test';
import * as fs from 'fs';
import JSZip from 'jszip';
import * as os from 'os';
import * as path from 'path';

import {
  openProjectFromGrid,
  waitForIndexedDBStable,
} from '../common/test-helpers';
import { expect, test } from './fixtures';
const tmpDir = os.tmpdir();

/**
 * Navigate to the project settings Actions tab.
 * Idempotent: safe to call multiple times within one test.
 */
async function openActionsTab(page: Page): Promise<void> {
  await page.getByTestId('sidebar-settings-button').click();
  await expect(page.getByTestId('settings-tab-content')).toBeVisible();
  await page.getByTestId('nav-actions').click();
}

/**
 * Open the fixture project (idempotent).
 */
async function openProject(page: Page): Promise<void> {
  if (await page.getByTestId('project-card').first().isVisible()) {
    await openProjectFromGrid(page);
  }
  await expect(page.getByTestId('project-tree')).toBeVisible();
}

/**
 * Trigger an export and save to a temp file. Returns the saved file path
 * and the suggested filename from the browser.
 */
async function exportToTempFile(
  page: Page,
  prefix: string
): Promise<{ filePath: string; filename: string }> {
  await openActionsTab(page);
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export-project-button').click();
  const download = await downloadPromise;
  const filename = download.suggestedFilename();
  const filePath = path.join(tmpDir, `${prefix}-${Date.now()}.zip`);
  await download.saveAs(filePath);
  expect(await download.failure()).toBeNull();
  return { filePath, filename };
}

/**
 * Verify a ZIP and extract its manifest.json (cross-platform via JSZip).
 */
async function verifyZipContents(zipPath: string): Promise<{
  manifest?: Record<string, unknown>;
}> {
  const zipData = fs.readFileSync(zipPath);
  const zip = await JSZip.loadAsync(zipData);

  let manifest: Record<string, unknown> | undefined;
  const manifestFile = zip.file('manifest.json');
  if (manifestFile) {
    const manifestContent = await manifestFile.async('string');
    manifest = JSON.parse(manifestContent) as Record<string, unknown>;
  }

  return { manifest };
}

test.describe('Local Project Export and Import', () => {
  test('export, import dialog checks, and import under a new slug', async ({
    localPageWithProject: page,
  }) => {
    await openProject(page);
    const { filePath: exportedFile, filename } = await exportToTempFile(
      page,
      'export'
    );

    await test.step('the export is a ZIP with the project manifest', async () => {
      expect(filename).toMatch(/test-project.*\.zip$/);
      const { manifest } = await verifyZipContents(exportedFile);
      expect(manifest?.['version']).toBe(1);
      expect(manifest?.['originalSlug']).toBe('test-project');
      expect(manifest?.['projectTitle']).toBe('Test Project');
    });

    await test.step('settings → import opens the import dialog', async () => {
      await openActionsTab(page);
      await page.getByTestId('import-project-button').click();
      await expect(page.getByTestId('import-drop-zone')).toBeVisible();
      await expect(page.getByTestId('import-browse-button')).toBeVisible();
      await expect(page.getByTestId('import-cancel-button')).toBeVisible();
    });

    await test.step('cancel button closes the dialog', async () => {
      await page.getByTestId('import-cancel-button').click();
      await expect(page.getByTestId('import-drop-zone')).not.toBeVisible();
    });

    await test.step('invalid ZIP file shows a parse error', async () => {
      await openActionsTab(page);
      await page.getByTestId('import-project-button').click();
      await expect(page.getByTestId('import-drop-zone')).toBeVisible();

      const invalidZipPath = path.join(tmpDir, `invalid-${Date.now()}.zip`);
      fs.writeFileSync(invalidZipPath, 'This is not a valid ZIP file');

      await page.getByTestId('import-file-input').setInputFiles(invalidZipPath);
      await expect(page.getByTestId('import-parse-error')).toBeVisible();

      // Reset the dialog state for the next steps.
      await page.getByTestId('import-cancel-button').click();
      if (fs.existsSync(invalidZipPath)) fs.unlinkSync(invalidZipPath);
    });

    await test.step('slug input rejects invalid format and accepts valid one', async () => {
      await openActionsTab(page);
      await page.getByTestId('import-project-button').click();
      await page.getByTestId('import-file-input').setInputFiles(exportedFile);
      await expect(page.getByTestId('import-slug-input')).toBeVisible();

      // Uppercase characters are invalid.
      await page.getByTestId('import-slug-input').fill('Invalid-SLUG');
      await expect(page.getByTestId('import-start-button')).toBeDisabled();

      // Lowercase + digits + hyphens are valid.
      await page.getByTestId('import-slug-input').fill('valid-slug-123');
      await expect(page.getByTestId('import-start-button')).toBeEnabled();
    });

    await test.step('collision with existing slug disables the import button', async () => {
      // Continue using the already-uploaded file in the same dialog.
      await page.getByTestId('import-slug-input').fill('unique-slug-test');
      await expect(page.getByTestId('import-start-button')).toBeEnabled();

      // 'test-project' is the fixture project's slug.
      await page.getByTestId('import-slug-input').fill('test-project');
      await expect(page.getByTestId('import-start-button')).toBeDisabled();
    });

    const newSlug = `roundtrip-${Date.now()}`;

    await test.step('start import and confirm success dialog reports the new slug', async () => {
      await expect(page.getByTestId('import-archive-info')).toBeVisible();
      await page.getByTestId('import-slug-input').fill(newSlug);
      await expect(page.getByTestId('import-start-button')).toBeEnabled();
      await page.getByTestId('import-start-button').click();
      await expect(page.getByTestId('import-success')).toBeVisible();
      await expect(page.getByTestId('import-result-slug')).toContainText(
        newSlug
      );
      await page.getByTestId('import-done-button').click();
    });

    await test.step('home page now lists 2 projects, including imported title', async () => {
      await page.goto('/');
      await page.waitForLoadState('domcontentloaded');

      // Restrict to .cover-item to avoid duplicates from nested mat-card.
      const projectCards = page.locator(
        '.cover-item[data-testid="project-card"]'
      );
      await expect(projectCards).toHaveCount(2);

      await expect(
        projectCards.filter({ hasText: 'Test Project' })
      ).toHaveCount(2);
    });

    if (fs.existsSync(exportedFile)) fs.unlinkSync(exportedFile);
  });

  test('a backup shows its own text where its project was deleted', async ({
    localPageWithProject: page,
  }) => {
    const readme = page.locator('ngx-editor .ProseMirror');
    const write = async (text: string) => {
      await page.getByTestId('element-README').click();
      await readme.click();
      await page.keyboard.press('Control+A');
      await page.keyboard.type(text);
      await waitForIndexedDBStable(
        page,
        'local:testuser:test-project:readme-001'
      );
    };

    await openProject(page);
    await write('The text of the backup.');
    const { filePath: backup } = await exportToTempFile(page, 'restore');
    await write('What was written over it!');

    await test.step('delete the project in its settings', async () => {
      await page.getByTestId('sidebar-settings-button').click();
      await page.getByTestId('nav-danger').click();
      await page.getByTestId('delete-project-button').click();
      await page.getByTestId('confirm-dialog-input').fill('test-project');
      await page.getByTestId('confirm-delete-button').click();
      await expect(page.getByTestId('project-card')).toHaveCount(0);
    });

    await test.step('restore the backup at the same address', async () => {
      await page.getByTestId('import-first-project-button').click();
      await page.getByTestId('import-file-input').setInputFiles(backup);
      await expect(page.getByTestId('import-slug-input')).toHaveValue(
        'test-project'
      );
      await page.getByTestId('import-start-button').click();
      await expect(page.getByTestId('import-success')).toBeVisible();
      await page.getByTestId('import-done-button').click();
    });

    await page.goto('/testuser/test-project');
    await page.getByTestId('element-README').click();
    await expect(readme).toHaveText('The text of the backup.');

    fs.unlinkSync(backup);
  });

  test('a backup keeps the description of an entry beside its fields', async ({
    localPageWithProject: page,
  }) => {
    const description = page.locator('#identity-panel-description-input');
    const openEntry = async (name: string) => {
      await page.getByTestId(`element-${name}`).click();
      await page.getByTestId('nav-identity').click();
      await expect(description).toBeVisible();
    };
    // Their templates have a group of fields and a field called "description".
    const vales = page
      .getByTestId('field-description.overview')
      .locator('textarea');
    const brassKey = page.getByTestId('field-description').locator('textarea');
    const exportEntries = async () => {
      const { filePath } = await exportToTempFile(page, 'entries');
      const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
      const entries = await zip.file('worldbuilding.json')!.async('string');
      return { filePath, entries };
    };

    await openProject(page);
    for (const [template, name, text] of [
      ['region-v1', 'Vales', 'Where Ada grew up'],
      ['wb-item-v1', 'Brass key', 'Opens the lighthouse'],
      ['character-v1', 'Ada', 'A first idea of Ada'],
    ]) {
      await page.getByTestId('toolbar-home-button').click();
      await page.getByTestId('create-new-element').click();
      await page.getByTestId(`element-type-${template}`).click();
      await page.getByTestId('element-name-input').fill(name);
      await page.getByTestId('create-element-button').click();
      await expect(page.locator('mat-dialog-container')).toBeHidden();
      await openEntry(name);
      await description.fill(text);
      await description.blur();
    }
    await openEntry('Vales');
    await page.getByTestId('nav-description').click();
    await vales.fill('Fertile land');
    await openEntry('Brass key');
    await page.getByTestId('nav-basic').click();
    await brassKey.fill('Small, green with age');
    await brassKey.blur();

    await test.step('all of it is in the copy', async () => {
      const { filePath } = await exportEntries();
      await openActionsTab(page);
      await page.getByTestId('import-project-button').click();
      await page.getByTestId('import-file-input').setInputFiles(filePath);
      await page.getByTestId('import-slug-input').fill('the-copy');
      await page.getByTestId('import-start-button').click();
      await expect(page.getByTestId('import-success')).toBeVisible();
      fs.unlinkSync(filePath);
      await page.goto('/testuser/the-copy');

      await openEntry('Vales');
      await expect(description).toHaveValue('Where Ada grew up');
      await page.getByTestId('nav-description').click();
      await expect(vales).toHaveValue('Fertile land');
      await openEntry('Brass key');
      await expect(description).toHaveValue('Opens the lighthouse');
      await page.getByTestId('nav-basic').click();
      await expect(brassKey).toHaveValue('Small, green with age');
    });

    await test.step('a backup of the copy has what was written since', async () => {
      await openEntry('Ada');
      await expect(description).toHaveValue('A first idea of Ada');
      await description.fill('Ada after months of work');
      await description.blur();

      const { filePath, entries } = await exportEntries();

      expect(entries).toContain('Ada after months of work');
      expect(entries).not.toContain('A first idea of Ada');
      fs.unlinkSync(filePath);
    });
  });
});
