import { type Page } from '@playwright/test';

import { openProjectFromGrid } from '../common/test-helpers';
import {
  ARRIVAL,
  card,
  chapter,
  deleteProject,
  downloadFromGrid,
  expectRemoved,
  keepOlderCopy,
  ON_THE_TRAIN,
  openDangerZone,
  PROLOGUE,
  TITLE,
  writeAtEnd,
  writeChapter,
} from '../common/two-devices';
import { createProject, expect } from './fixtures';
import { test, type TwoDevices } from './two-devices';

/**
 * A device keeps its copy of a project under the project's address. When
 * another device gives the project a new address, or deletes it and makes a new
 * one with the same name, the copy has to stay with its own project: nothing of
 * it may get into the other one, and nothing that was written may be lost.
 */

/** Gives the project a new address on the first device, which it answers. */
async function rename({ first, username, slug }: TwoDevices): Promise<string> {
  const newSlug = `${slug}-renamed`;
  await openDangerZone(first, `${username}/${slug}`);
  await first.getByTestId('rename-project-button').click();
  await first.getByTestId('new-slug-input').fill(newSlug);
  await first.getByTestId('confirm-rename-button').click();
  await first.waitForURL(`**/${newSlug}/settings`);
  return `${username}/${newSlug}`;
}

/** Makes another project where the first one was, on the first device. */
async function startAgain(
  { first, slug }: TwoDevices,
  title: string
): Promise<void> {
  await createProject(first, title, slug);
  await writeChapter(first, 'Prologue', PROLOGUE);
}

/** The second device writes something that the server doesn't get. */
async function writeOnTheTrain(devices: TwoDevices): Promise<void> {
  await devices.restartWithoutServer();
  await devices.second.getByTestId('element-Arrival').click();
  await writeAtEnd(devices.second, ON_THE_TRAIN);
}

/** What was written on the train is on the other device too. */
async function expectWrittenAt(page: Page, address: string): Promise<void> {
  await page.goto(`/${address}`);
  await page.getByTestId('element-Arrival').click();
  await expect(chapter(page)).toContainText(`${ARRIVAL}${ON_THE_TRAIN}`);
}

test.describe('A project on two devices', () => {
  test('that is renamed takes along what the other one had not sent', async ({
    devices,
  }) => {
    // It starts both devices again several times.
    test.slow();
    const { first, second, username, slug } = devices;
    await writeOnTheTrain(devices);
    const newAddress = await rename(devices);
    await startAgain(devices, 'Another Book');
    await devices.bringServerUp();

    await test.step('to its new address', async () => {
      await second.goto('/');
      await openProjectFromGrid(second, card(second, TITLE));
      await second.waitForURL(`**/${newAddress}**`);
      await second.getByTestId('element-Arrival').click();
      await expect(chapter(second)).toContainText(ON_THE_TRAIN);
      await expectWrittenAt(first, newAddress);
    });

    await test.step('and nothing to the project at the old one', async () => {
      await second.goto('/');
      await downloadFromGrid(second, 'Another Book');
      await second.getByTestId('element-Prologue').click();
      await expect(chapter(second)).toContainText(PROLOGUE);
      await expect(second.getByTestId('element-Arrival')).toHaveCount(0);

      await first.goto(`/${username}/${slug}`);
      await expect(first.getByTestId('element-Prologue')).toBeVisible();
      await expect(first.getByTestId('element-Arrival')).toHaveCount(0);
    });
  });

  test('that is renamed stays open where it is open', async ({ devices }) => {
    const { first, second } = devices;
    await second.getByTestId('element-Arrival').click();
    await expect(chapter(second)).toContainText(ARRIVAL);

    const newAddress = await rename(devices);

    await second.waitForURL(`**/${newAddress}/document/**`);
    await expect(chapter(second)).toContainText(ARRIVAL);
    await writeAtEnd(second, ON_THE_TRAIN);
    await expectWrittenAt(first, newAddress);
  });

  test('that is deleted goes from the other one too', async ({ devices }) => {
    const { first, second, username, slug } = devices;
    await deleteProject(first, `${username}/${slug}`);

    await second.goto('/');

    await expectRemoved(second, slug);
  });

  test('that is replaced is kept if it may hold something new', async ({
    devices,
  }) => {
    const { first, second, username, slug } = devices;
    await writeOnTheTrain(devices);
    await deleteProject(first, `${username}/${slug}`);
    await startAgain(devices, TITLE);
    await devices.bringServerUp();
    await second.goto('/');

    const title = await keepOlderCopy(second);

    await test.step('and the other one gets it', async () => {
      await first.goto('/');
      await downloadFromGrid(first, title);
      await first.getByTestId('element-Arrival').click();
      await expect(chapter(first)).toContainText(`${ARRIVAL}${ON_THE_TRAIN}`);
    });

    await test.step('beside the new one', async () => {
      await first.goto(`/${username}/${slug}`);
      await expect(first.getByTestId('element-Prologue')).toBeVisible();
      await expect(first.getByTestId('element-Arrival')).toHaveCount(0);
    });
  });
});
