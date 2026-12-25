import { type Page } from '@playwright/test';

import { expect, openProjectFromGrid, test } from './fixtures';

async function createProject(page: Page, slug: string): Promise<string> {
  await page.goto('/create-project');

  await page.getByTestId('next-button').click();
  await page.getByTestId('project-title-input').fill('Yjs Collaboration Test');
  await page.getByTestId('project-slug-input').fill(slug);
  await page.getByTestId('create-project-button').click();
  await page.waitForURL(new RegExp(slug));

  const pathParts = new URL(page.url()).pathname.split('/').filter(Boolean);
  if (pathParts.length < 2) {
    throw new Error(`Unexpected project URL: ${page.url()}`);
  }
  return `/${pathParts[0]}/${pathParts[1]}`;
}

/**
 * Holds back everything the page and the server send each other over the Yjs
 * sockets, so edits in two browsers are made without either having seen the
 * other's, as when they happen at the same moment.
 */
async function controlSync(page: Page) {
  let held = false;
  const waiting: Array<() => void> = [];
  const pass = (send: () => void) => {
    if (held) waiting.push(send);
    else send();
  };
  await page.routeWebSocket(/\/api\/v1\/ws\/yjs/, ws => {
    const server = ws.connectToServer();
    ws.onMessage(message => pass(() => server.send(message)));
    server.onMessage(message => pass(() => ws.send(message)));
  });
  return {
    hold: () => {
      held = true;
    },
    release: () => {
      held = false;
      waiting.splice(0).forEach(send => send());
    },
  };
}

async function createDocument(page: Page, name: string): Promise<void> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-item').click();
  await page.getByTestId('element-name-input').fill(name);
  await page.getByTestId('create-element-button').click();
  await expect(page.getByTestId(`element-${name}`)).toHaveCount(1);
}

/** The names in the project tree, top to bottom. */
function treeNames(page: Page): Promise<Array<string | null>> {
  return page
    .getByTestId('project-tree')
    .getByRole('treeitem')
    .evaluateAll(rows => rows.map(row => row.getAttribute('aria-label')));
}

async function createCanvasAndOpen(
  page: Page,
  name = 'Shared Canvas'
): Promise<string> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-canvas').click();

  const nameInput = page.getByTestId('element-name-input');
  await nameInput.waitFor({ state: 'visible' });
  await nameInput.fill(name);
  await page.getByTestId('create-element-button').click();
  // A canvas is set up (size + page colours) before it is created.
  await page.getByTestId('canvas-setup-confirm').click();

  await expect(page.getByTestId('canvas-container')).toBeVisible();
  return page.url();
}

test.describe('Yjs Collaboration Regressions', () => {
  test('does not show ghost presence after repeated refreshes by one user', async ({
    authenticatedPage: page,
  }) => {
    const slug = `yjs-presence-${Date.now()}`;
    await createProject(page, slug);
    await createCanvasAndOpen(page, 'Presence Canvas');

    // Regression: stale awareness state used to accumulate on each refresh.
    for (let i = 0; i < 3; i++) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('canvas-container')).toBeVisible();
      await expect
        .poll(async () => page.getByTestId('presence-indicator').count(), {
          timeout: 12_000,
          message: 'Presence indicator should stay hidden with only one user',
        })
        .toBe(0);
    }
  });

  test('syncs canvas metadata edits across two live tabs', async ({
    authenticatedPage: pageA,
  }) => {
    const slug = `yjs-canvas-${Date.now()}`;
    await createProject(pageA, slug);
    const canvasUrl = await createCanvasAndOpen(pageA, 'Live Sync Canvas');

    const context = pageA.context();
    const pageB = await context.newPage();
    pageB.on('console', () => {});

    try {
      await pageB.goto(canvasUrl);
      await expect(pageB.getByTestId('canvas-container')).toBeVisible();

      await expect(pageA.getByTestId('layer-item')).toHaveCount(1);
      await expect(pageB.getByTestId('layer-item')).toHaveCount(1);

      await pageA
        .getByTestId('canvas-sidebar')
        .getByTestId('add-layer-button')
        .click();

      await expect
        .poll(
          async () =>
            pageB
              .getByTestId('canvas-sidebar')
              .getByTestId('layer-item')
              .count(),
          {
            timeout: 15_000,
            message: 'Second tab should receive live layer updates via Yjs',
          }
        )
        .toBe(2);
    } finally {
      await pageB.close();
    }
  });

  test('merges simultaneous changes to the tree without duplicating it', async ({
    authenticatedPage: pageA,
    browser,
  }) => {
    const syncA = await controlSync(pageA);
    const slug = `yjs-tree-${Date.now()}`;
    await createProject(pageA, slug);
    await createDocument(pageA, 'Shared');

    // The same account in another browser, with storage of its own.
    const context = await browser.newContext({
      storageState: await pageA.context().storageState(),
    });
    try {
      const pageB = await context.newPage();
      const syncB = await controlSync(pageB);
      // On a new device the button downloads the project first, then opens it.
      await pageB.goto('/');
      await openProjectFromGrid(pageB);
      const begin = pageB.getByTestId('cover-open-begin');
      await expect(begin).toHaveText('Begin');
      await begin.click();
      await expect(pageB.getByTestId('element-Shared')).toBeVisible();
      const before = await treeNames(pageA);
      await expect.poll(() => treeNames(pageB)).toEqual(before);

      syncA.hold();
      syncB.hold();
      await createDocument(pageA, 'From A');
      await createDocument(pageB, 'From B');
      expect(await treeNames(pageA)).not.toContain('From B');
      expect(await treeNames(pageB)).not.toContain('From A');
      syncA.release();
      syncB.release();

      const expected = [...before, 'From A', 'From B'].sort();
      for (const page of [pageA, pageB]) {
        await expect
          .poll(async () => (await treeNames(page)).sort())
          .toEqual(expected);
      }
      expect(await treeNames(pageB)).toEqual(await treeNames(pageA));

      // And from what was stored, not just what was on screen.
      await pageB.reload();
      await expect
        .poll(async () => (await treeNames(pageB)).sort())
        .toEqual(expected);
    } finally {
      await context.close();
    }
  });
});
