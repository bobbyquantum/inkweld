import { type Page } from '@playwright/test';
import * as Y from 'yjs';

import {
  documentDbName,
  waitForIndexedDBPersisted,
} from '../common/test-helpers';
import { controlServer, expect, getApiBaseUrl, test } from './fixtures';

/**
 * Starting the app while the server is unreachable used to leave a project
 * offline for good: the first WebSocket handshake failed before any reconnect
 * handling was installed, so only Retry or a reload brought it back. And what
 * was written in a chapter that was closed again stayed on the device until
 * somebody opened that chapter there. A snapshot stayed there for good.
 *
 * The page can't load with the whole network down, so the server is made
 * unreachable for the reload instead: its HTTP API aborted and its Yjs
 * WebSockets closed, which is what an offline start looks like to the app. Only
 * the API: Docker serves the app itself from the same origin. The browser is
 * then taken offline and back online to fire the real events.
 */

/** The sidebar strap: shown only while the project is not synced. */
function offlineStrap(page: Page) {
  return page.getByTestId('connection-strap').filter({ visible: true });
}

async function createProjectAndOpenReadme(
  page: Page,
  slug: string
): Promise<void> {
  await page.goto('/create-project');
  // Worldbuilding (Empty), whose README is the readme-001 document below
  await page.getByTestId('template-group-worldbuilding').click();
  await page.getByTestId('template-worldbuilding-empty').click();
  await page.getByTestId('next-button').click();
  await page.getByTestId('project-title-input').fill('Offline Start');
  await page.getByTestId('project-slug-input').fill(slug);
  await page.getByTestId('create-project-button').click();
  await expect(page).toHaveURL(new RegExp(slug));
  await expect(page.getByTestId('project-tree')).toBeVisible();

  await page.getByTestId('element-README').click();
  await expect(page.getByTestId('document-editor')).toBeVisible();
}

/** The text of the open chapter. */
function openProse(page: Page) {
  return page.getByTestId('document-editor').locator('.ProseMirror');
}

/** Add text at the end of the open chapter. */
async function write(page: Page, text: string): Promise<void> {
  const prose = openProse(page);
  await prose.click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(` ${text}`);
  await expect(prose).toContainText(text);
}

/** Write in the README and wait until this device has stored it, too. */
async function writeOnline(page: Page, documentId: string): Promise<void> {
  await write(page, 'Written online.');
  const readmeDb = await documentDbName(page, documentId);
  await waitForIndexedDBPersisted(page, readmeDb, ['Written online.']);
}

async function takeSnapshot(page: Page, name: string): Promise<void> {
  await page.getByTestId('toolbar-snapshots').click();
  await page.getByTestId('create-snapshot-btn').click();
  // Until the field has the focus, the window can still empty it
  await expect(page.getByTestId('snapshot-name-input')).toBeFocused();
  await page.getByTestId('snapshot-name-input').fill(name);
  await page.getByTestId('create-snapshot-submit-btn').click();
  await expect(page.getByTestId('snapshot-name')).toHaveText(name);
  await page.getByTestId('close-snapshots-dialog').click();
}

/** The snapshots of a project ("username/slug") on the server. */
async function serverSnapshots(
  page: Page,
  projectKey: string
): Promise<{ name: string; createdAt: string }[]> {
  const token = await page.evaluate(
    () => localStorage.getItem('srv:server-1:auth_token') ?? ''
  );
  const response = await page.request.get(
    `${getApiBaseUrl()}/api/v1/snapshots/${projectKey}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  return (await response.json()) as { name: string; createdAt: string }[];
}

/** Read an unsigned LEB128 varint (lib0's encoding) at `at`. */
function readVarUint(bytes: Uint8Array, at: number): [number, number] {
  let value = 0;
  let shift = 0;
  let pos = at;
  for (;;) {
    const byte = bytes[pos++];
    value += (byte & 0x7f) * 2 ** shift;
    if (byte < 0x80) return [value, pos];
    shift += 7;
  }
}

/**
 * The server's copy of a prose document as text, read the way a fresh client
 * would: authenticate the Yjs socket, send sync step 1 with an empty state
 * vector and apply the step-2 reply. Nothing local is involved.
 */
async function serverDocumentText(
  page: Page,
  documentId: string
): Promise<string> {
  const token = await page.evaluate(
    () => localStorage.getItem('srv:server-1:auth_token') ?? ''
  );
  // y-websocket appends `/<room>` (an empty room) to the URL, so the app's
  // documents live under the id with a trailing slash. Ask for the same one.
  const wsUrl = `${getApiBaseUrl().replace(/^http/, 'ws')}/api/v1/ws/yjs?documentId=${documentId}/`;
  const doc = new Y.Doc();
  try {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('No sync reply from the server'));
      }, 10_000);
      ws.onerror = () => reject(new Error('WebSocket error'));
      ws.onopen = () => {
        ws.send(token);
        // messageSync (0), syncStep1 (0), state vector of an empty doc. Sent
        // straight after the token, as y-websocket does: the server queues it
        // until auth completes. (The Durable Object says `authenticated`
        // before its document is loaded, and drops frames sent in between.)
        ws.send(new Uint8Array([0, 0, 1, 0]));
      };
      ws.onmessage = (event: MessageEvent) => {
        if (typeof event.data === 'string') {
          // Throttled (the Workers backend limits reconnects per document):
          // report nothing yet and let the caller poll again.
          if (event.data.startsWith('access-denied')) {
            clearTimeout(timer);
            ws.close();
            resolve();
          }
          return;
        }
        const bytes = new Uint8Array(event.data as ArrayBuffer);
        const [type, afterType] = readVarUint(bytes, 0);
        const [step, afterStep] = readVarUint(bytes, afterType);
        if (type !== 0 || step !== 1) return; // only syncStep2
        const [length, start] = readVarUint(bytes, afterStep);
        Y.applyUpdate(doc, bytes.subarray(start, start + length));
        clearTimeout(timer);
        ws.close();
        resolve();
      };
    });
    return doc.getXmlFragment('prosemirror').toJSON();
  } finally {
    doc.destroy();
  }
}

/** Ask to delete the only snapshot in the open list. */
async function deleteSnapshot(page: Page): Promise<void> {
  await page.locator('[data-testid^="snapshot-menu-"]').click();
  await page.locator('[data-testid^="delete-snapshot-"]').click();
  await page.getByTestId('confirm-delete-button').click();
}

test.describe('Reconnect after an offline start', () => {
  test.describe.configure({ timeout: 240_000 });

  test('reconnects by itself and sends the edits made offline', async ({
    authenticatedPage: page,
  }) => {
    const server = await controlServer(page);
    const slug = `offline-start-${Date.now()}`;
    const documentId = `${page.testCredentials.username}:${slug}:readme-001`;
    await createProjectAndOpenReadme(page, slug);
    // Saved locally before the reload, so the offline start has it.
    await writeOnline(page, documentId);

    await test.step('start with the server unreachable', async () => {
      await server.takeDown();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(openProse(page)).toContainText('Written online.');
      await expect(offlineStrap(page)).toBeVisible();
    });

    await test.step('edit while offline', async () => {
      await page.context().setOffline(true);
      await write(page, 'Written offline.');
    });

    await test.step('come back online without pressing Retry', async () => {
      await server.bringUp();
      await page.context().setOffline(false);
      await expect(offlineStrap(page)).toHaveCount(0, { timeout: 30_000 });
    });

    await test.step('the offline edit reached the server', async () => {
      await expect
        .poll(() => serverDocumentText(page, documentId), {
          // Spaced past the Workers backend's 5 s reconnect cooldown.
          intervals: [1_000, 6_000],
          timeout: 45_000,
        })
        .toContain('Written offline.');
    });
  });

  test('opens what is on this device while the server gives no answer', async ({
    authenticatedPage: page,
  }) => {
    const server = await controlServer(page);
    const slug = `silent-server-${Date.now()}`;
    await createProjectAndOpenReadme(page, slug);
    /** Opens a character from the README; it has to be there within `ms`. */
    const openCharacter = async (name: string, ms?: number) => {
      await page.getByTestId(`element-${name}`).click();
      const basics = page.getByTestId('nav-basic');
      await expect(basics).toBeVisible({ timeout: ms });
      await basics.click();
      await expect(page.getByTestId('field-input-fullName')).toHaveValue(name);
      await page.getByTestId('element-README').click();
      await expect(basics).toBeHidden();
    };
    for (const name of ['Mira', 'Tom']) {
      await page.getByTestId('create-new-element').click();
      await page.getByTestId('element-type-character-v1').click();
      await page.getByTestId('element-name-input').fill(name);
      await page.getByTestId('create-element-button').click();
      await openCharacter(name);
    }
    const prose = page.getByTestId('document-editor').locator('.ProseMirror');
    await prose.click();
    await page.keyboard.press('End');
    await page.keyboard.insertText(' Written at home.');
    await waitForIndexedDBPersisted(
      page,
      await documentDbName(
        page,
        `${page.testCredentials.username}:${slug}:readme-001`
      ),
      ['Written at home.']
    );
    const readme = page.url();
    await page.goto('/');
    await expect(page.getByTestId('project-card').first()).toBeVisible();

    await server.fallSilent();

    await test.step('the bookshelf', async () => {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('project-card').first()).toBeVisible({
        timeout: 15_000,
      });
    });

    await test.step('a text', async () => {
      await page.goto(readme, { waitUntil: 'domcontentloaded' });
      await expect(prose).toContainText('Written at home.', {
        timeout: 20_000,
      });
    });

    await test.step('characters, and only the first takes a moment', async () => {
      await openCharacter('Mira', 10_000);
      await openCharacter('Tom', 2500);
    });
  });

  test('sends a chapter that was closed before the connection returned, and its snapshot', async ({
    authenticatedPage: page,
  }) => {
    const server = await controlServer(page);
    const slug = `offline-closed-${Date.now()}`;
    const { username } = page.testCredentials;
    const documentId = `${username}:${slug}:readme-001`;
    await createProjectAndOpenReadme(page, slug);
    await writeOnline(page, documentId);

    await test.step('write with the server unreachable', async () => {
      await server.takeDown();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(offlineStrap(page)).toBeVisible();
      await write(page, 'Written on the train.');
      await takeSnapshot(page, 'On the train');
      await page.getByTestId('toolbar-home-button').click();
      // The home page's code has to arrive before the network is taken away
      await expect(page).toHaveURL(new RegExp(`/${slug}$`));
      await expect(openProse(page)).toHaveCount(0);
    });

    const arrivedAt = Date.now();
    await test.step('come back online with the chapter closed', async () => {
      await page.context().setOffline(true);
      await server.bringUp();
      await page.context().setOffline(false);
      await expect(offlineStrap(page)).toHaveCount(0, { timeout: 30_000 });
    });

    await test.step('the server gets it while the chapter stays closed', async () => {
      await expect
        .poll(() => serverDocumentText(page, documentId), {
          // Spaced past the Workers backend's 5 s reconnect cooldown.
          intervals: [1_000, 6_000],
          timeout: 45_000,
        })
        .toContain('Written on the train.');
      await expect(openProse(page)).toHaveCount(0);
    });

    const onTheTrain = async () =>
      (await serverSnapshots(page, `${username}/${slug}`)).filter(
        ({ name }) => name === 'On the train'
      );
    await test.step('and the snapshot, with the time it was taken', async () => {
      await expect
        .poll(onTheTrain, { timeout: 30_000 })
        .toEqual([expect.objectContaining({ name: 'On the train' })]);
      const [{ createdAt }] = await onTheTrain();
      expect(Date.parse(createdAt)).toBeLessThan(arrivedAt);
    });

    await test.step('deletes the snapshot in both places or in none', async () => {
      const name = page.getByTestId('snapshot-name');
      const retry = page.getByTestId('retry-notice-button');
      await page.getByTestId('element-README').click();
      await server.takeDown();
      await page.getByTestId('toolbar-snapshots').click();
      // Others may be missing from this list, and it says so
      await expect(retry).toBeVisible();
      await deleteSnapshot(page);
      await expect(page.getByText('Failed to delete snapshot')).toBeVisible();
      await expect(name).toHaveText('On the train');

      await server.bringUp();
      await retry.click();
      await expect(retry).toHaveCount(0);
      await deleteSnapshot(page);
      await expect(name).toHaveCount(0);
      expect(await onTheTrain()).toEqual([]);
    });
  });
});
