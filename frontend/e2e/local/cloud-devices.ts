import { type Page } from '@playwright/test';

import { FakeNextcloud } from '../common/fake-nextcloud';
import { createProjectWithTwoSteps } from '../common/test-helpers';
import {
  ARRIVAL,
  downloadFromGrid,
  TITLE,
  writeChapter,
} from '../common/two-devices';
import { expect, test as base } from './fixtures';

/** The user name of the profile in the cloud. */
export const WRITER = 'ann';

export interface CloudDevices {
  cloud: FakeNextcloud;
  /** The address of the project that both have. */
  slug: string;
  first: Page;
  /** Has the project with its chapter "Arrival", and the project open. */
  second: Page;
}

/** Makes a project that has nothing in it but a README, and opens it. */
export async function createEmptyProject(
  page: Page,
  title: string,
  slug: string
): Promise<void> {
  await page.goto('/');
  await createProjectWithTwoSteps(
    page,
    title,
    slug,
    undefined,
    'worldbuilding-empty'
  );
}

/** Begins to sync now, and not only some seconds after the last change. */
export async function syncNow(page: Page): Promise<void> {
  await page.getByTestId('user-menu-button').first().click();
  await page.getByTestId('cloud-sync-now-button').click();
  await page.keyboard.press('Escape');
}

/** Waits until a text that was just written is in the cloud. */
export async function expectSent(
  page: Page,
  cloud: FakeNextcloud,
  text: string
): Promise<void> {
  await syncNow(page);
  await expect.poll(() => cloud.holds(text)).toBe(true);
}

async function connect(page: Page, cloud: FakeNextcloud): Promise<void> {
  await page.goto('/setup');
  await page.getByTestId('cloud-mode-button').click();
  await page.getByTestId('cloud-provider-nextcloud').click();
  await page.getByTestId('nextcloud-url-input').fill(cloud.url);
  await page.getByTestId('nextcloud-user-input').fill(cloud.loginName);
  await page.getByTestId('nextcloud-password-input').fill(cloud.appPassword);
  await page.getByTestId('connect-nextcloud-button').click();
}

/** Somebody works on two devices, which only meet in a cloud folder. */
export const test = base.extend<{ devices: CloudDevices }>({
  devices: async ({ browser }, use) => {
    const cloud = new FakeNextcloud();
    const openDevice = async (): Promise<Page> => {
      const context = await browser.newContext();
      await context.addInitScript(() =>
        localStorage.setItem('inkweld-tutorial-autostart', 'off')
      );
      await cloud.connect(context);
      return context.newPage();
    };
    const slug = 'two-devices';

    const first = await openDevice();
    await connect(first, cloud);
    await first.getByTestId('cloud-displayname-input').fill('Ann Writer');
    await first.getByTestId('cloud-username-input').fill(WRITER);
    await first.getByTestId('finish-cloud-setup-button').click();
    await expect(first.getByTestId('home-content-container')).toBeVisible();
    await createEmptyProject(first, TITLE, slug);
    await writeChapter(first, 'Arrival', ARRIVAL);
    await expectSent(first, cloud, ARRIVAL);

    const second = await openDevice();
    await connect(second, cloud);
    await second.getByTestId(`cloud-continue-${WRITER}`).click();
    await downloadFromGrid(second, TITLE);
    await expect(second.getByTestId('element-Arrival')).toBeVisible();

    await use({ cloud, slug, first, second });
    await Promise.all([first, second].map(page => page.context().close()));
  },
});
