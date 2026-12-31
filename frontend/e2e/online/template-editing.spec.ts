/**
 * A template that is edited on two devices - Server Mode
 *
 * Every save writes the whole template. So an open editor has to show what
 * another device saved, or what one of its snapshots put back, or its own next
 * save undoes that.
 */
import { type Page } from '@playwright/test';

import {
  createProjectWithTwoSteps,
  openCharacterTemplate,
} from '../common/test-helpers';
import { expect, openProjectFromGrid, test } from './fixtures';

const fields = (page: Page) => page.getByTestId('field-edit');

test.describe('Template editing', () => {
  test('should follow changes, restored snapshots and deletion', async ({
    authenticatedPage: pageA,
    browser,
  }) => {
    await createProjectWithTwoSteps(
      pageA,
      'Shared Templates',
      `shared-templates-${Date.now()}`,
      undefined,
      'worldbuilding-empty'
    );
    await openCharacterTemplate(pageA);
    await pageA.getByTestId('nav-basic').click();
    await expect(fields(pageA).first()).toBeVisible();
    const before = await fields(pageA).count();

    const context = await browser.newContext({
      storageState: await pageA.context().storageState(),
    });
    try {
      const pageB = await context.newPage();
      await pageB.goto('/');
      // The first press downloads the project to this device.
      await openProjectFromGrid(pageB);
      const begin = pageB.getByTestId('cover-open-begin');
      await expect(begin).toHaveText('Begin');
      await begin.click();
      await openCharacterTemplate(pageB);
      await pageB.getByTestId('nav-basic').click();
      const expectFields = async (added: number) => {
        await expect(fields(pageA)).toHaveCount(before + added);
        await expect(fields(pageB)).toHaveCount(before + added);
      };

      await test.step('a field from each device is kept', async () => {
        await pageA.getByTestId('add-field-basic').click();
        await expectFields(1);
        await pageB.getByTestId('add-field-basic').click();
        await expectFields(2);
      });

      await test.step('a snapshot from the other device can be restored', async () => {
        await pageA.getByTestId('toolbar-snapshots').click();
        await pageA.getByTestId('snapshot-create').click();
        const name = pageA.getByTestId('snapshot-name-input');
        await name.fill('Two more fields');
        await expect(name).toHaveValue('Two more fields');
        await pageA.getByTestId('create-snapshot-submit-btn').click();
        await expect(pageA.getByTestId('snapshot-restore')).toHaveCount(1);
        await pageA.getByTestId('snapshots-close').click();
        await pageA.getByTestId('add-field-basic').click();
        await expectFields(3);

        await pageB.getByTestId('toolbar-snapshots').click();
        await pageB.getByTestId('snapshot-restore').click();
        await pageB.getByTestId('confirm-delete-button').click();
        await expectFields(2);
        await pageB.getByTestId('snapshots-close').click();
      });

      await test.step('the editor of a deleted template closes', async () => {
        await pageA.getByTestId('sidebar-settings-button').click();
        await pageA.getByTestId('nav-templates').click();
        const character = pageA
          .getByTestId('template-card')
          .filter({ has: pageA.getByText('Character', { exact: true }) });
        await character.getByTestId('delete-template-button').click();
        await pageA.getByTestId('confirm-delete-button').click();
        await expect(character).toHaveCount(0);

        await expect(pageB.getByTestId('template-editor-page')).toBeHidden();
        await expect(pageB).not.toHaveURL(/\/schema\//);
      });
    } finally {
      await context.close();
    }
  });
});
