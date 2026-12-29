import { type Page } from '@playwright/test';

import {
  exportProjectArchive,
  waitForElementsDocPersisted,
} from '../common/test-helpers';
import {
  type AuthenticatedPage,
  controlServer,
  createProject,
  expect,
  openProjectFromGrid,
  test as base,
} from './fixtures';

/**
 * A device knows the name of a chapter as soon as it is made on another one,
 * but its text only once the chapter was fetched. Until then nothing may take
 * the chapter for an empty one: whoever saw an empty page would write on it.
 */

const ARRIVAL = 'The ferry comes in at dawn.';
const STORM = 'The mast breaks.';
const LETTER = 'Ada reads it twice.';

/** Makes a chapter, which opens, and writes into it. */
async function writeChapter(
  page: Page,
  name: string,
  text: string
): Promise<void> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-item').click();
  await page.getByTestId('element-name-input').fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(
    page.getByTestId('document-breadcrumbs').locator('nav')
  ).toContainText(name);
  await writeAtEnd(page, text);
}

/** Writes at the end of the open chapter. */
async function writeAtEnd(page: Page, text: string): Promise<void> {
  const prose = page.getByTestId('document-editor').locator('.ProseMirror');
  await prose.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.insertText(text);
  await expect(prose).toContainText(text);
}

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

interface TwoDevices {
  first: AuthenticatedPage;
  /** Has the project with its chapter "Arrival", and the project open. */
  second: Page;
  /** Makes a chapter on the first device; only its name reaches the second. */
  writeElsewhere: (name: string, text: string) => Promise<void>;
  /** Starts the second device again while the server is out of reach. */
  restartWithoutServer: () => Promise<void>;
  /** Starts the second device again once the server is back. */
  restartWithServer: () => Promise<void>;
}

const test = base.extend<{ devices: TwoDevices }>({
  devices: async ({ authenticatedPage: first, browser }, use) => {
    const slug = `two-devices-${Date.now()}`;
    await createProject(first, 'Two Devices', slug);
    await writeChapter(first, 'Arrival', ARRIVAL);

    // The same account in another browser, with storage of its own.
    const context = await browser.newContext({
      storageState: await first.context().storageState(),
      viewport: { width: 1600, height: 900 },
    });
    const second = await context.newPage();
    const server = await controlServer(second);
    const restart = async () => {
      await second.reload();
      await expect(second.getByTestId('element-Arrival')).toBeVisible();
    };

    await second.goto('/');
    // The first press downloads the project to this device.
    await openProjectFromGrid(second);
    const begin = second.getByTestId('cover-open-begin');
    await expect(begin).toHaveText('Begin');
    await begin.click();
    await expect(second.getByTestId('element-Arrival')).toBeVisible();

    await use({
      first,
      second,
      writeElsewhere: async (name, text) => {
        await writeChapter(first, name, text);
        await expect(second.getByTestId(`element-${name}`)).toBeVisible();
        const { username } = first.testCredentials;
        await waitForElementsDocPersisted(second, username, slug, [name]);
      },
      restartWithoutServer: async () => {
        await server.takeDown();
        await restart();
      },
      restartWithServer: async () => {
        await server.bringUp();
        await restart();
      },
    });
    await context.close();
  },
});

test.describe('Chapters from another device', () => {
  test('are missing, not empty, until they were fetched', async ({
    devices,
  }) => {
    const { second } = devices;
    await devices.writeElsewhere('The storm', STORM);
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

    await test.step('the chapter says that it is not here', async () => {
      await second.getByTestId('element-The storm').click();
      await expect(
        second.getByTestId('unsynchronized-document-warning')
      ).toBeVisible();
      await expect(second.getByTestId('document-editor')).toHaveCount(0);
    });

    await test.step('its text comes once the server is back', async () => {
      await devices.restartWithServer();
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
