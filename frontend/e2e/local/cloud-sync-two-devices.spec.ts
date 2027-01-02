import {
  ARRIVAL,
  chapter,
  deleteProject,
  downloadFromGrid,
  expectRemoved,
  keepOlderCopy,
  ON_THE_TRAIN,
  PROLOGUE,
  TITLE,
  writeAtEnd,
  writeChapter,
} from '../common/two-devices';
import {
  createEmptyProject,
  expectSent,
  syncNow,
  test,
  WRITER,
} from './cloud-devices';
import { expect } from './fixtures';

/**
 * With Cloud Sync no server says which project has an address: two devices only
 * find each other's files in a folder. A project that was deleted, or another
 * one at the same address, must not mix with the copy on the other device.
 */

test.describe('A project in Cloud Sync on two devices', () => {
  test('that is deleted goes from the other one too', async ({ devices }) => {
    const { cloud, slug, first, second } = devices;
    await deleteProject(first, `${WRITER}/${slug}`);
    await expect
      .poll(() => cloud.list(`/projects/${WRITER}/${slug}`))
      .toEqual([]);

    await second.goto('/');

    await expectRemoved(second, slug);
  });

  test('that is replaced is kept if it may hold something new', async ({
    devices,
  }) => {
    const { cloud, slug, first, second } = devices;
    cloud.cutOff(second.context());
    await second.getByTestId('element-Arrival').click();
    await writeAtEnd(second, ON_THE_TRAIN);
    await deleteProject(first, `${WRITER}/${slug}`);
    await createEmptyProject(first, TITLE, slug);
    await writeChapter(first, 'Prologue', PROLOGUE);
    await expectSent(first, cloud, PROLOGUE);
    cloud.bringBack(second.context());
    await second.goto('/');

    const title = await keepOlderCopy(second);

    await test.step('and the other one gets it', async () => {
      await expectSent(second, cloud, ON_THE_TRAIN);
      await first.goto('/');
      await downloadFromGrid(first, title);
      await first.getByTestId('element-Arrival').click();
      await expect(chapter(first)).toContainText(`${ARRIVAL}${ON_THE_TRAIN}`);
    });

    await test.step('beside the new one', async () => {
      await first.goto(`/${WRITER}/${slug}`);
      await expect(first.getByTestId('element-Prologue')).toBeVisible();
      await expect(first.getByTestId('element-Arrival')).toHaveCount(0);
    });
  });

  test('stays apart from one that the other made at the same address', async ({
    devices,
  }) => {
    const { cloud, first, second } = devices;
    const caravan = 'The caravan leaves without her.';
    cloud.cutOff(second.context());
    await createEmptyProject(second, 'Salt Road', 'new-book');
    await writeChapter(second, 'Caravan', caravan);
    await createEmptyProject(first, 'Night Ferry', 'new-book');
    await writeChapter(first, 'Prologue', PROLOGUE);
    await expectSent(first, cloud, PROLOGUE);

    cloud.bringBack(second.context());
    const moved = second.waitForURL(`**/${WRITER}/new-book-2/**`);
    // It also syncs by itself some seconds after the last change. When that
    // comes first, the page moves and takes the menu with the button along.
    await Promise.race([syncNow(second), moved]);

    await test.step('and goes on at a free one, also while it is open', async () => {
      await moved;
      await expect(chapter(second)).toContainText(caravan);
      await expect.poll(() => cloud.holds(caravan)).toBe(true);
    });

    await test.step('with both on both devices', async () => {
      await first.goto('/');
      await downloadFromGrid(first, 'Salt Road');
      await first.getByTestId('element-Caravan').click();
      await expect(chapter(first)).toContainText(caravan);
      await expect(first.getByTestId('element-Prologue')).toHaveCount(0);

      await second.goto('/');
      await downloadFromGrid(second, 'Night Ferry');
      await second.getByTestId('element-Prologue').click();
      await expect(chapter(second)).toContainText(PROLOGUE);
      await expect(second.getByTestId('element-Caravan')).toHaveCount(0);
    });
  });
});
