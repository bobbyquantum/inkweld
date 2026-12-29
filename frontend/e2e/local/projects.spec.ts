/**
 * Project Workflow Tests - Local Mode
 *
 * Tests that verify project creation, management, and navigation
 * work correctly in pure local mode without any server connection.
 *
 * One test of the create-project form, as its steps share visits to
 * /create-project, and one with two tabs. Opening a project from the grid is in
 * launch.spec.ts.
 */
import { type Page } from '@playwright/test';

import {
  createProjectWithTwoSteps,
  openProjectFromGrid,
} from '../common/test-helpers';
import { expect, test } from './fixtures';
/**
 * Navigate to /create-project and advance past the template-selection step
 * to the project-details form.
 */
async function gotoProjectDetailsForm(page: Page): Promise<void> {
  await page.goto('/create-project');
  // Step 1: template selection — default is pre-selected, just hit Next.
  await page.getByRole('button', { name: /next/i }).click();
}

test.describe('Local Project Workflows', () => {
  test('create-project form: validation, slug auto-gen, URL preview, creation, cancel', async ({
    localPageWithProject: page,
  }) => {
    await test.step('create button disabled until required fields populated', async () => {
      await gotoProjectDetailsForm(page);
      await expect(page.getByTestId('create-project-button')).toBeDisabled();

      await page.getByTestId('project-slug-input').fill('test-slug');
      await expect(page.getByTestId('create-project-button')).toBeDisabled();

      await page.getByTestId('project-title-input').fill('Test Title');
      await expect(page.getByTestId('create-project-button')).toBeEnabled();
    });

    await test.step('slug auto-generates from title on blur', async () => {
      // Re-enter the form so we can test slug auto-gen with empty slug.
      await gotoProjectDetailsForm(page);
      await page.getByTestId('project-title-input').fill('My Awesome Project');
      await page.getByTestId('project-title-input').blur();

      await expect(page.getByTestId('project-slug-input')).not.toHaveValue('');
      const slugValue = await page
        .getByTestId('project-slug-input')
        .inputValue();
      expect(slugValue).toMatch(/^[a-z0-9-]+$/);
    });

    await test.step('URL preview displays current slug', async () => {
      await page.getByTestId('project-slug-input').fill('preview-test');
      await expect(page.getByTestId('project-url-preview')).toBeVisible();
      await expect(page.getByTestId('project-url-preview')).toContainText(
        'preview-test'
      );
    });

    await test.step('long titles and descriptions are accepted, and the project is stored', async () => {
      // Stay on the same form; just refill with long content.
      const longTitle = 'A'.repeat(100);
      const longDescription = 'B'.repeat(500);

      await page.getByTestId('project-title-input').fill(longTitle);
      await page.getByTestId('project-slug-input').fill('long-content-test');
      await page.getByTestId('project-description-input').fill(longDescription);

      await expect(page.getByTestId('create-project-button')).toBeEnabled();
      await page.getByTestId('create-project-button').click();
      await expect(page).toHaveURL(/\/.*\/long-content-test/);
      const stored = await page.evaluate(() =>
        localStorage.getItem('local:inkweld-local-projects')
      );
      expect(stored).toContain('long-content-test');
    });

    await test.step('cancel via back button returns to home', async () => {
      await gotoProjectDetailsForm(page);
      await page.getByTestId('project-title-input').fill('Cancelled Project');
      await page.getByLabel('Back').click();
      await expect(page).toHaveURL('/');
    });
  });

  test('two tabs keep the books of each other', async ({
    localPageWithProject: page,
  }) => {
    const card = (tab: Page, title: string) =>
      tab.getByTestId('project-card').filter({ hasText: title }).first();
    const other = await page.context().newPage();
    await other.goto('/');
    await expect(card(other, 'Test Project')).toBeVisible();

    await createProjectWithTwoSteps(page, 'Night Train', 'night-train');
    await expect(card(other, 'Night Train')).toBeVisible();

    await openProjectFromGrid(other, card(other, 'Test Project'));
    await other.getByTestId('project-cover-edit').click();
    await other.getByTestId('edit-project-title-input').fill('Day Train');
    await other.getByTestId('edit-project-save').click();
    await expect(other.getByTestId('edit-project-dialog')).toBeHidden();

    await page.goto('/');
    await expect(card(page, 'Day Train')).toBeVisible();
    await expect(card(page, 'Night Train')).toBeVisible();
  });
});
