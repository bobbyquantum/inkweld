import { type Page } from '@playwright/test';

import { waitForElementsDocPersisted } from '../common/test-helpers';
import {
  ARRIVAL,
  downloadFromGrid,
  TITLE,
  writeChapter,
} from '../common/two-devices';
import {
  type AuthenticatedPage,
  controlServer,
  createProject,
  expect,
  test as base,
} from './fixtures';

export interface TwoDevices {
  /** Who works on both. */
  username: string;
  /** The address of the project that both have. */
  slug: string;
  first: AuthenticatedPage;
  /** Has the project with its chapter "Arrival", and the project open. */
  second: Page;
  /** Makes a chapter on the first device; only its name reaches the second. */
  writeElsewhere: (name: string, text: string) => Promise<void>;
  /** Starts the second device again while the server is out of reach. */
  restartWithoutServer: () => Promise<void>;
  /** Starts the second device again once the server is back. */
  restartWithServer: () => Promise<void>;
  /** The second device can reach the server again. */
  bringServerUp: () => Promise<void>;
}

/** Somebody works on one project on two devices. */
export const test = base.extend<{ devices: TwoDevices }>({
  devices: async ({ authenticatedPage: first, browser }, use) => {
    const { username } = first.testCredentials;
    const slug = `two-devices-${Date.now()}`;
    await createProject(first, TITLE, slug);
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
    await downloadFromGrid(second, TITLE);
    await expect(second.getByTestId('element-Arrival')).toBeVisible();

    await use({
      username,
      slug,
      first,
      second,
      writeElsewhere: async (name, text) => {
        await writeChapter(first, name, text);
        await expect(second.getByTestId(`element-${name}`)).toBeVisible();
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
      bringServerUp: () => server.bringUp(),
    });
    await context.close();
  },
});
