import { type Page } from '@playwright/test';

import {
  waitForElementsDocPersisted,
  waitForIndexedDBPersisted,
} from '../common/test-helpers';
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
  /**
   * Makes a chapter on the first device; only its name reaches the second.
   * Returns its id.
   */
  writeElsewhere: (name: string, text: string) => Promise<string>;
  /** Starts the second device again while the server is out of reach. */
  restartWithoutServer: () => Promise<void>;
  /** Starts the second device again once the server is back. */
  restartWithServer: () => Promise<void>;
  /** The second device can reach the server again. */
  bringServerUp: () => Promise<void>;
}

/** Where the browser of a device keeps a chapter of the project. */
export const databaseOf = (
  { username, slug }: Pick<TwoDevices, 'username' | 'slug'>,
  chapterId: string
): string => `srv:server-1:${username}:${slug}:${chapterId}`;

/** Somebody works on one project on two devices. */
export const test = base.extend<{ devices: TwoDevices }>({
  devices: async ({ authenticatedPage: first, browser }, use) => {
    const { username } = first.testCredentials;
    const slug = `two-devices-${Date.now()}`;
    // The id of the chapter that is open on the first device.
    const openChapter = () => new URL(first.url()).pathname.split('/').at(-1)!;
    await createProject(first, TITLE, slug);
    await writeChapter(first, 'Arrival', ARRIVAL);
    const arrival = databaseOf({ username, slug }, openChapter());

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
    // Its text comes after its name, on a slow machine quite a while after.
    await waitForIndexedDBPersisted(second, arrival, [ARRIVAL]);

    await use({
      username,
      slug,
      first,
      second,
      writeElsewhere: async (name, text) => {
        await writeChapter(first, name, text);
        await expect(second.getByTestId(`element-${name}`)).toBeVisible();
        await waitForElementsDocPersisted(second, username, slug, [name]);
        return openChapter();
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
