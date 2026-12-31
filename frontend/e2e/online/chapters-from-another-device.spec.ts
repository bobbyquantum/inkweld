import { type Page } from '@playwright/test';

import { exportProjectArchive } from '../common/test-helpers';
import { ARRIVAL, writeAtEnd } from '../common/two-devices';
import { expect } from './fixtures';
import { databaseOf, test } from './two-devices';

/**
 * A device knows the name of a chapter as soon as it is made on another one,
 * but its text only once the chapter was fetched. Until then nothing may take
 * the chapter for an empty one: whoever saw an empty page would write on it.
 */

const STORM = 'The mast breaks.';
const LETTER = 'Ada reads it twice.';

/** What an export of the open project holds, by the name of the chapter. */
async function exportChapters(page: Page): Promise<Record<string, string>> {
  await page.getByTestId('sidebar-settings-button').click();
  const archive = await exportProjectArchive(page);
  const read = async (name: string): Promise<unknown> =>
    JSON.parse((await archive.file(name)?.async('string')) ?? '[]');
  const elements = (await read('elements.json')) as {
    id: string;
    name: string;
  }[];
  const documents = (await read('documents.json')) as {
    elementId: string;
    content: unknown;
  }[];
  const names = new Map(elements.map(({ id, name }) => [id, name]));
  return Object.fromEntries(
    documents.map(({ elementId, content }) => [
      names.get(elementId) ?? elementId,
      JSON.stringify(content),
    ])
  );
}

/** What a browser has of a chapter if it is closed when the chapter arrives. */
async function cutOffDownload(page: Page, database: string): Promise<void> {
  await page.evaluate(
    name =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('updates', { autoIncrement: true });
          request.result.createObjectStore('custom');
        };
        request.onsuccess = () => {
          request.result.close();
          resolve();
        };
        request.onerror = () =>
          reject(request.error ?? new Error('open failed'));
      }),
    database
  );
}

test.describe('Chapters from another device', () => {
  test('are missing, not empty, until they were fetched', async ({
    devices,
  }) => {
    const { second } = devices;
    const letter = await devices.writeElsewhere('The letter', LETTER);
    await cutOffDownload(second, databaseOf(devices, letter));
    const storm = await devices.writeElsewhere('The storm', STORM);
    await devices.restartWithoutServer();

    // It goes through the text of every chapter.
    await test.step('search the project', async () => {
      await second.getByTestId('toolbar-project-search-button').click();
      await second.getByTestId('project-search-input').fill('ferry');
      await expect(second.getByTestId('project-search-result-0')).toContainText(
        ARRIVAL
      );
      await expect(second.getByTestId('project-search-progress')).toHaveCount(
        0
      );
      await second.keyboard.press('Escape');
      await expect(second.getByTestId('project-search-dialog')).toHaveCount(0);
    });

    const expectNotHere = async (name: string, id: string) => {
      await second.getByTestId(`element-${name}`).click();
      await second.waitForURL(`**/document/${id}`);
      await expect(
        second.getByTestId('unsynchronized-document-warning')
      ).toBeVisible();
      await expect(second.getByTestId('document-editor')).toHaveCount(0);
    };

    await test.step('a chapter says that it is not here', async () => {
      await expectNotHere('The storm', storm);
      await expectNotHere('The letter', letter);
    });

    await test.step('its text comes once the server is back', async () => {
      await devices.restartWithServer();
      await second.getByTestId('element-The letter').click();
      await expect(second.getByTestId('document-editor')).toContainText(LETTER);
      await second.getByTestId('element-The storm').click();
      await expect(second.getByTestId('document-editor')).toContainText(STORM);
    });
  });

  test('open without waiting for the rest of the project', async ({
    devices,
  }) => {
    const { first, second } = devices;
    await devices.writeElsewhere('The storm', STORM);
    // Syncing a project begins with this request, which now gets no answer.
    const { username } = first.testCredentials;
    let projectSyncs = 0;
    await second.route(
      url => url.pathname.includes(`/projects/${username}/`),
      () => void projectSyncs++
    );

    await second.getByTestId('element-The storm').click();
    await expect(second.getByTestId('document-editor')).toContainText(STORM);
    await expect.poll(() => projectSyncs).toBeGreaterThan(0);

    // The next one opens too while that sync is still running.
    await devices.writeElsewhere('The letter', LETTER);
    await second.getByTestId('element-The letter').click();
    await expect(second.getByTestId('document-editor')).toContainText(LETTER);
  });

  test('are fetched for a backup, or named if they can not be', async ({
    devices,
  }) => {
    const { first, second } = devices;

    await test.step('with a connection', async () => {
      const added = ' Nobody waits.';
      await writeAtEnd(first, added);
      await devices.writeElsewhere('The storm', STORM);

      // Again and again, because a text can arrive after its chapter's name.
      await expect
        .poll(() => exportChapters(second))
        .toMatchObject({
          Arrival: expect.stringContaining(added),
          'The storm': expect.stringContaining(STORM),
        });
    });

    await test.step('without a connection', async () => {
      await devices.writeElsewhere('The letter', LETTER);
      await devices.restartWithoutServer();

      const chapters = await exportChapters(second);

      expect(chapters['The storm']).toContain(STORM);
      expect(Object.keys(chapters)).not.toContain('The letter');
      await expect(second.locator('mat-snack-bar-container')).toContainText(
        'without the text of The letter'
      );
    });
  });
});
