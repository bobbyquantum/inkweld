import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, type Locator, type Page } from '@playwright/test';
import JSZip from 'jszip';

/**
 * Asserts that the dialog containing the given test id fits the viewport:
 * the overlay pane stays inside the screen bounds and the dialog surface
 * needs no horizontal scrolling (content is never wider than the dialog
 * itself). Intended for mobile-width regression tests — Material caps the
 * pane at calc(100vw - 32px) on phones, which hardcoded content
 * min-widths used to overflow.
 *
 * @param page - Playwright page
 * @param testId - data-testid of any element inside the dialog to check
 */
export async function expectDialogFitsViewport(
  page: Page,
  testId: string
): Promise<void> {
  const fit = await page.evaluate(tid => {
    const origin = document.querySelector(`[data-testid="${tid}"]`);
    const pane = origin?.closest<HTMLElement>('.cdk-overlay-pane');
    const surface = pane?.querySelector<HTMLElement>('.mat-mdc-dialog-surface');
    if (!pane || !surface) return null;
    const rect = pane.getBoundingClientRect();
    return {
      paneWithinViewport: rect.left >= 0 && rect.right <= window.innerWidth,
      surfaceWidth: surface.clientWidth,
      surfaceScrollWidth: surface.scrollWidth,
    };
  }, testId);
  expect(fit).not.toBeNull();
  expect(fit!.paneWithinViewport).toBe(true);
  expect(fit!.surfaceScrollWidth).toBeLessThanOrEqual(fit!.surfaceWidth + 1);
}

/**
 * IndexedDB database name of a prose document (`username:slug:elementId`) in
 * the active profile. Documents are stored under the profile's storage
 * prefix, mirroring `StorageContextService.getPrefixForConfig`: `local:` (or
 * `local-…:` / `cloud-…:`) for the id itself, `srv:{configId}:` for a server.
 */
export async function documentDbName(
  page: Page,
  documentId: string
): Promise<string> {
  const prefix = await page.evaluate(() => {
    const raw = localStorage.getItem('inkweld-app-config');
    const id = raw
      ? (JSON.parse(raw) as { activeConfigId?: string }).activeConfigId
      : undefined;
    if (!id) return 'local:';
    return id === 'local' || id.startsWith('local-') || id.startsWith('cloud-')
      ? `${id}:`
      : `srv:${id}:`;
  });
  return `${prefix}${documentId}`;
}

/**
 * Poll the `updates` object store of a document's database until the
 * concatenated Yjs update bytes contain all of the given UTF-8 strings.
 *
 * The app stores every Yjs document update as a raw `Uint8Array` in an
 * auto-incremented `updates` store keyed by the document name. The Yjs state
 * encodes each value verbatim, so once a value has been written and flushed it
 * appears as a UTF-8 substring of the stored bytes. This lets tests synchronise
 * on real persistence (instead of a fixed debounce wait) before reloading.
 *
 * @param page - Playwright page
 * @param dbName - IndexedDB database name (e.g. `local:worldbuilding:user:slug:id`)
 * @param expected - Substrings that must all be present in the persisted bytes
 */
export async function waitForIndexedDBPersisted(
  page: Page,
  dbName: string,
  expected: string[]
): Promise<void> {
  await expect
    .poll(async () => {
      const present = await page.evaluate(
        async ({ name, needles }) => {
          // Opening it would make it, and keep the app from making it.
          const databases = await indexedDB.databases();
          if (!databases.some(database => database.name === name)) return false;
          const text = new TextDecoder('utf-8');
          const open = indexedDB.open(name);
          let db: IDBDatabase | undefined;
          try {
            db = await new Promise<IDBDatabase>((resolve, reject) => {
              open.onsuccess = () => resolve(open.result);
              open.onerror = () =>
                reject(open.error ?? new Error('open failed'));
            });
            const store = db
              .transaction('updates', 'readonly')
              .objectStore('updates');
            const records = await new Promise<Uint8Array[]>(
              (resolve, reject) => {
                const req = store.getAll();
                req.onsuccess = () => resolve(req.result as Uint8Array[]);
                req.onerror = () =>
                  reject(req.error ?? new Error('get failed'));
              }
            );
            const all = text.decode(
              records.reduce((acc, r) => {
                const merged = new Uint8Array(acc.length + r.length);
                merged.set(acc);
                merged.set(r, acc.length);
                return merged;
              }, new Uint8Array(0))
            );
            return needles.every(n => all.includes(n));
          } catch {
            return false;
          } finally {
            db?.close();
          }
        },
        { name: dbName, needles: expected }
      );
      return present;
    })
    .toBe(true);
}

/**
 * Wait for a value to be persisted in the project elements document (the
 * Yjs doc that carries the element tree, publish plans, relationships, tags,
 * etc.).
 *
 * The elements doc is stored under
 * `{storagePrefix}{username}:{slug}:elements`, where the prefix depends on
 * the active app configuration (`local:` in local mode, `srv:{configId}:` in
 * server mode) — note there is no trailing slash locally (the trailing-slash
 * form from AGENTS.md is a server-side WebSocket room name only). The
 * database is created when the project's sync provider first connects, so
 * this helper resolves the exact database name from the live IndexedDB list,
 * polling until it appears. Every Yjs update is written to its
 * `updates` store immediately, so byte presence is a true observable of
 * persistence.
 *
 * @param page - Playwright page
 * @param username - Project owner username
 * @param slug - Project slug
 * @param expected - UTF-8 substrings that must appear in the persisted bytes
 */
export async function waitForElementsDocPersisted(
  page: Page,
  username: string,
  slug: string,
  expected: string[]
): Promise<void> {
  const suffix = `:${username}:${slug}:elements`;
  const needleBytes = expected;
  try {
    await expect
      .poll(
        async () => {
          const result = await page.evaluate(
            async ({ expectedSuffix, needles, username, slug }) => {
              // Candidate databases: whatever IndexedDB currently lists plus
              // the deterministic name derived from the app's own prefix rule
              // (config id 'local' → 'local:', otherwise 'srv:{configId}:'),
              // in both the plain and trailing-slash spellings.
              const configRaw = localStorage.getItem('inkweld-app-config');
              let prefix = 'srv:server-1:';
              try {
                const config = configRaw
                  ? (JSON.parse(configRaw) as {
                      activeConfigId?: string;
                    })
                  : null;
                const id = config?.activeConfigId;
                if (id) prefix = id === 'local' ? 'local:' : `srv:${id}:`;
              } catch {
                // keep default prefix
              }
              const deterministic = [
                `${prefix}${username}:${slug}:elements`,
                `${prefix}${username}:${slug}:elements/`,
                `${username}:${slug}:elements`,
                `${username}:${slug}:elements/`,
              ];
              const listed =
                typeof indexedDB.databases === 'function'
                  ? (await indexedDB.databases())
                      .map(db => db.name)
                      .filter(
                        (n): n is string => !!n && n.endsWith(expectedSuffix)
                      )
                  : [];
              const candidates = [...new Set([...listed, ...deterministic])];

              const text = new TextDecoder('utf-8');
              for (const name of candidates) {
                try {
                  const open = indexedDB.open(name);
                  const db = await new Promise<IDBDatabase>(
                    (resolve, reject) => {
                      open.onsuccess = () => resolve(open.result);
                      open.onerror = () =>
                        reject(open.error ?? new Error('open failed'));
                    }
                  );
                  if (!db.objectStoreNames.contains('updates')) {
                    db.close();
                    continue;
                  }
                  const store = db
                    .transaction('updates', 'readonly')
                    .objectStore('updates');
                  const records = await new Promise<Uint8Array[]>(
                    (resolve, reject) => {
                      const req = store.getAll();
                      req.onsuccess = () => resolve(req.result as Uint8Array[]);
                      req.onerror = () =>
                        reject(req.error ?? new Error('get failed'));
                    }
                  );
                  db.close();
                  const all = text.decode(
                    records.reduce((acc, r) => {
                      const merged = new Uint8Array(acc.length + r.length);
                      merged.set(acc);
                      merged.set(r, acc.length);
                      return merged;
                    }, new Uint8Array(0))
                  );
                  if (needles.every(n => all.includes(n))) return name;
                } catch {
                  // Missing DB / store — try the next candidate.
                }
              }
              return null;
            },
            { expectedSuffix: suffix, needles: needleBytes, username, slug }
          );
          return result;
        },
        { timeout: 45_000 }
      )
      .not.toBeNull();
  } catch (error) {
    // Surface the actual IndexedDB contents so a naming mismatch is
    // diagnosable from the CI log alone.
    const dbs = await page
      .evaluate(async () =>
        typeof indexedDB.databases === 'function'
          ? (await indexedDB.databases()).map(db => db.name)
          : 'indexedDB.databases unavailable'
      )
      .catch(() => 'page evaluate failed');
    const detail = typeof dbs === 'string' ? dbs : JSON.stringify(dbs);
    throw new Error(
      `elements doc "${suffix}" never contained ${JSON.stringify(
        needleBytes
      )}; IndexedDB contains: ${detail}`,
      { cause: error }
    );
  }
}

/**
 * Wait until the project elements document has no more pending persisted
 * updates (the update count stops changing). Use this when the change to
 * await has no greppable byte signature (e.g. numeric or boolean edits that
 * are encoded as binary, not text) but every edit rewrites the document as
 * a single update, so a settled count proves the last edit was flushed.
 *
 * @param page - Playwright page
 * @param username - Project owner username
 * @param slug - Project slug
 */
export async function waitForElementsDocSettled(
  page: Page,
  username: string,
  slug: string
): Promise<void> {
  const suffix = `:${username}:${slug}:elements`;
  let dbName: string | null = null;
  await expect
    .poll(async () => {
      dbName = await page.evaluate(async expectedSuffix => {
        if (typeof indexedDB.databases !== 'function') return null;
        const dbs = await indexedDB.databases();
        const matches = dbs.flatMap(db =>
          db.name && db.name.endsWith(expectedSuffix) ? [db.name] : []
        );
        const withSlash = matches.find(n => n.endsWith(':elements/'));
        return withSlash ?? matches[0] ?? null;
      }, suffix);
      return dbName;
    })
    .not.toBeNull();
  await waitForIndexedDBStable(page, dbName!);
}

/**
 * Return the number of `updates` records currently stored in a document's
 * database. One record is added per applied update, so this count grows
 * whenever a Yjs change is persisted.
 */
export async function countIndexedDBUpdates(
  page: Page,
  dbName: string
): Promise<number> {
  return page.evaluate(async name => {
    const open = indexedDB.open(name);
    try {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error ?? new Error('open failed'));
      });
      const store = db
        .transaction('updates', 'readonly')
        .objectStore('updates');
      const count = await new Promise<number>((resolve, reject) => {
        const req = store.count();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('count failed'));
      });
      db.close();
      return count;
    } catch {
      return 0;
    }
  }, dbName);
}

/**
 * Poll until additional Yjs updates have been persisted to a database,
 * confirming that a debounced save flushed (e.g. a background deletion). A
 * deletion is encoded structurally in Yjs and cannot be detected by searching
 * for a removed substring (old records are append-only), so we wait for the
 * persisted update count to grow past the given baseline.
 *
 * @param page - Playwright page
 * @param dbName - IndexedDB database name
 * @param baseline - Update count captured before the save being awaited
 */
export async function waitForIndexedDBFlush(
  page: Page,
  dbName: string,
  baseline: number
): Promise<void> {
  await expect
    .poll(() => countIndexedDBUpdates(page, dbName))
    .toBeGreaterThan(baseline);
}

/**
 * Wait until the persisted update count for a database stops changing, i.e.
 * any in-flight debounced saves have settled. Use this before capturing a
 * baseline so a trailing save from an earlier step isn't mistaken for the one
 * the test is about to trigger.
 */
export async function waitForIndexedDBStable(
  page: Page,
  dbName: string
): Promise<void> {
  await expect
    .poll(
      async () => {
        const first = await countIndexedDBUpdates(page, dbName);
        await new Promise(resolve => setTimeout(resolve, 500));
        const second = await countIndexedDBUpdates(page, dbName);
        return first === second ? second : -1;
      },
      { intervals: [600] }
    )
    .toBeGreaterThanOrEqual(0);
}

/**
 * Press a keyboard shortcut using the Control modifier key.
 *
 * All E2E test pages override `navigator.platform` to `'Linux x86_64'` via
 * `addInitScript`, so the Angular app always checks `event.ctrlKey`. This
 * avoids the macOS issue where Chromium intercepts Cmd+P (print) and
 * Cmd+Shift+F (find-in-page) at the browser level before they reach JS.
 *
 * @param page - Playwright page
 * @param key - Key combo without modifier, e.g. `'p'`, `'Shift+f'`, `'Shift+KeyI'`
 */
export async function pressShortcut(page: Page, key: string): Promise<void> {
  await page.keyboard.press(`Control+${key}`);
}

/**
 * Demo asset paths (relative to workspace root)
 */
export const DEMO_ASSETS = {
  covers: {
    demo1: 'assets/demo_covers/demo_cover_1.png',
    inkweld1: 'assets/demo_covers/inkweld_cover_1.png',
    worldbuilding1: 'assets/demo_covers/worldbuilding_cover_1.png',
  },
  images: {
    cyberCityscape: 'assets/demo_images/cyber-cityscape.png',
    demoCharacter: 'assets/demo_images/demo-character.png',
    landscapePencil: 'assets/demo_images/landscape-pencil-art.png',
  },
} as const;

/**
 * Get the absolute path to a demo asset
 */
export function getDemoAssetPath(relativePath: string): string {
  // Go from frontend/e2e to workspace root
  return join(process.cwd(), '..', relativePath);
}

/**
 * Load a demo asset file as a base64 string
 */
export async function loadDemoAssetBase64(
  relativePath: string
): Promise<string> {
  const absolutePath = getDemoAssetPath(relativePath);
  const buffer = await readFile(absolutePath);
  return buffer.toString('base64');
}

/**
 * Store a real image file from assets into IndexedDB
 * @param page Playwright page
 * @param projectKey Project key (username/slug)
 * @param mediaId Media ID for storage
 * @param assetPath Path to asset relative to workspace root
 * @param filename Display filename in the media record
 */
export async function storeRealMediaInIndexedDB(
  page: Page,
  projectKey: string,
  mediaId: string,
  assetPath: string,
  filename: string
): Promise<void> {
  const base64Data = await loadDemoAssetBase64(assetPath);

  await page.evaluate(
    async ({ projectKey, mediaId, base64Data, filename }) => {
      // Convert base64 to blob
      const binaryString = atob(base64Data);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.codePointAt(i)!;
      }
      const blob = new Blob([bytes], { type: 'image/png' });

      const key = `${projectKey}:${mediaId}`;
      const record = {
        id: key,
        blob,
        mimeType: 'image/png',
        size: blob.size,
        createdAt: new Date().toISOString(),
        filename,
      };

      const request = indexedDB.open('local:inkweld-media', 1);
      await new Promise<void>((resolve, reject) => {
        request.onerror = () => reject(new Error('Failed to open database'));
        request.onupgradeneeded = event => {
          const db = (event.target as IDBOpenDBRequest).result;
          if (!db.objectStoreNames.contains('media')) {
            db.createObjectStore('media', { keyPath: 'id' });
          }
        };
        request.onsuccess = () => resolve();
      });
      const db = request.result;
      const tx = db.transaction('media', 'readwrite');
      const store = tx.objectStore('media');
      store.put(record);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () =>
          reject(tx.error ?? new Error('Failed to store media'));
        tx.onerror = () =>
          reject(tx.error ?? new Error('Failed to store media'));
      });
      db.close();
    },
    { projectKey, mediaId, base64Data, filename }
  );
}

/**
 * Store a sample EPUB file (real empty EPUB structure) in IndexedDB
 * This creates a minimal valid EPUB file rather than random bytes
 */
export async function storeRealEpubInIndexedDB(
  page: Page,
  projectKey: string,
  fileId: string,
  filename: string
): Promise<void> {
  await page.evaluate(
    async ({ projectKey, fileId, filename }) => {
      // Create a minimal EPUB-like structure as a real file
      // EPUBs are ZIP files with specific structure
      // For testing, we create a simple but valid-looking blob
      const encoder = new TextEncoder();
      const mimetype = encoder.encode('application/epub+zip');

      // Create blob from the mimetype content (minimal but real content)
      const blob = new Blob([mimetype], { type: 'application/epub+zip' });

      const key = `${projectKey}:published-${fileId}`;
      const record = {
        id: key,
        blob,
        mimeType: 'application/epub+zip',
        size: blob.size,
        createdAt: new Date().toISOString(),
        filename,
      };

      const request = indexedDB.open('local:inkweld-media', 1);
      await new Promise<void>((resolve, reject) => {
        request.onerror = () => reject(new Error('Failed to open database'));
        request.onupgradeneeded = event => {
          const db = (event.target as IDBOpenDBRequest).result;
          if (!db.objectStoreNames.contains('media')) {
            db.createObjectStore('media', { keyPath: 'id' });
          }
        };
        request.onsuccess = () => resolve();
      });
      const db = request.result;
      const tx = db.transaction('media', 'readwrite');
      const store = tx.objectStore('media');
      store.put(record);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () =>
          reject(tx.error ?? new Error('Failed to store epub'));
        tx.onerror = () =>
          reject(tx.error ?? new Error('Failed to store epub'));
      });
      db.close();
    },
    { projectKey, fileId, filename }
  );
}

/**
 * Common test constants used across offline and online tests
 */
export const TEST_CONSTANTS = {
  // Default test users
  TEST_USER: 'testuser',
  ADMIN_USER: 'adminuser',

  // Common timeouts
  TIMEOUTS: {
    SHORT: 300,
    MEDIUM: 1000,
    LONG: 2000,
    NETWORK: 5000,
  },

  // Mobile viewport
  MOBILE_VIEWPORT: {
    width: 375,
    height: 667,
  },

  // Tablet viewport
  TABLET_VIEWPORT: {
    width: 768,
    height: 1024,
  },
} as const;

/**
 * Generate a unique username for testing
 * @param prefix Optional prefix for the username
 */
export function generateUniqueUsername(prefix = 'testuser'): string {
  return `${prefix}${Date.now()}`;
}

/**
 * Generate a unique project slug for testing
 * @param prefix Optional prefix for the slug
 */
export function generateUniqueSlug(prefix = 'test-project'): string {
  return `${prefix}-${Date.now()}`;
}

/**
 * Clear all browser storage (localStorage, sessionStorage, cookies)
 * @param page Playwright page
 */
export async function clearAllStorage(page: Page): Promise<void> {
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.context().clearCookies();
}

/**
 * Check if element is visible within viewport
 * @param page Playwright page
 * @param selector Element selector
 */
export async function isVisibleInViewport(
  page: Page,
  selector: string
): Promise<boolean> {
  const element = page.locator(selector);
  const box = await element.boundingBox();
  if (!box) return false;

  const viewport = page.viewportSize();
  if (!viewport) return false;

  return (
    box.y >= 0 &&
    box.x >= 0 &&
    box.y + box.height <= viewport.height &&
    box.x + box.width <= viewport.width
  );
}

/**
 * Scroll element into view
 * @param page Playwright page
 * @param selector Element selector
 */
export async function scrollIntoView(
  page: Page,
  selector: string
): Promise<void> {
  await page.locator(selector).scrollIntoViewIfNeeded();
}

/**
 * Take a screenshot with a descriptive name
 * @param page Playwright page
 * @param name Screenshot name
 */
export async function takeScreenshot(page: Page, name: string): Promise<void> {
  await page.screenshot({
    path: `test-results/screenshots/${name}-${Date.now()}.png`,
    fullPage: true,
  });
}

/**
 * Retry an action until it succeeds or max attempts reached
 * @param action The action to retry
 * @param maxAttempts Maximum number of attempts
 * @param delayMs Delay between attempts in milliseconds
 */
export async function retryAction<T>(
  action: () => Promise<T>,
  maxAttempts = 3,
  delayMs = 1000
): Promise<T> {
  let lastError: Error | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await action();
    } catch (error) {
      lastError = error as Error;
      if (attempt < maxAttempts) {
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }
  }

  throw lastError || new Error('Retry failed with unknown error');
}

/**
 * Wait for URL to match a pattern with timeout
 * @param page Playwright page
 * @param pattern URL pattern (string or regex)
 * @param timeout Timeout in milliseconds
 */
export async function waitForUrlPattern(
  page: Page,
  pattern: string | RegExp,
  timeout = 5000
): Promise<void> {
  await page.waitForURL(pattern, { timeout });
}

/**
 * Check if running in CI environment
 */
export function isCI(): boolean {
  return !!process.env['CI'];
}

/**
 * Mock slow network conditions
 * @param page Playwright page
 * @param delayMs Delay in milliseconds for all requests
 */
export async function mockSlowNetwork(
  page: Page,
  delayMs = 2000
): Promise<void> {
  await page.route('**/*', async route => {
    await new Promise(resolve => setTimeout(resolve, delayMs));
    await route.continue();
  });
}

/**
 * Fill form fields from an object
 * @param page Playwright page
 * @param fields Object mapping test IDs to values
 */
export async function fillFormFields(
  page: Page,
  fields: Record<string, string>
): Promise<void> {
  for (const [testId, value] of Object.entries(fields)) {
    await page.getByTestId(testId).fill(value);
  }
}

/**
 * Assert multiple elements are visible
 * @param page Playwright page
 * @param selectors Array of selectors to check
 */
export async function assertElementsVisible(
  page: Page,
  selectors: string[]
): Promise<void> {
  for (const selector of selectors) {
    const element = page.locator(selector);
    const isVisible = await element.isVisible();
    if (!isVisible) {
      throw new Error(`Element ${selector} is not visible`);
    }
  }
}

/**
 * Verify app mode from localStorage
 * @param page Playwright page
 */
export async function getAppMode(page: Page): Promise<string> {
  return page.evaluate(() => {
    const config = localStorage.getItem('inkweld-app-config');
    if (!config) return 'unknown';
    const parsed = JSON.parse(config) as { mode?: string };
    return parsed.mode || 'unknown';
  });
}

/**
 * Get offline projects from localStorage
 * @param page Playwright page
 */
export async function getOfflineProjects(
  page: Page
): Promise<Array<{ slug: string }>> {
  return page.evaluate(() => {
    const stored = localStorage.getItem('inkweld-local-projects');
    return stored ? (JSON.parse(stored) as Array<{ slug: string }>) : [];
  });
}
/**
 * The kind of project (picker card) each template belongs to when it is not
 * in the default one. Choosing a kind shows its templates; a kind with a
 * single template has no further choice.
 */
const TEMPLATE_GROUPS: Record<string, { group: string; single: boolean }> = {
  empty: { group: 'blank', single: true },
  'worldbuilding-empty': { group: 'worldbuilding', single: false },
  'worldbuilding-demo': { group: 'worldbuilding', single: false },
  'script-demo': { group: 'script', single: true },
  'ttrpg-empty': { group: 'tabletop-rpg', single: false },
  'ttrpg-demo': { group: 'tabletop-rpg', single: false },
};

/** Pick a project template on the create-project page, whatever its kind. */
export async function selectProjectTemplate(
  page: Page,
  templateId: string
): Promise<void> {
  const entry = TEMPLATE_GROUPS[templateId];
  if (entry) {
    await page.click(`[data-testid="template-group-${entry.group}"]`);
    if (entry.single) return;
  }
  await page.click(`[data-testid="template-${templateId}"]`);
}

/**
 * Create a project with the two-step flow (template selection + project details)
 * @param page Playwright page
 * @param projectTitle The project title
 * @param projectSlug The project slug
 * @param description Optional project description
 * @param templateId Optional template ID to select (defaults to first template which is selected by default)
 */
export async function createProjectWithTwoSteps(
  page: Page,
  projectTitle: string,
  projectSlug: string,
  description?: string,
  templateId?: string
): Promise<void> {
  // Click Create menu, then "New Project" to navigate to create page
  await page.getByTestId('create-new-project-button').click();
  await page.getByTestId('create-new-project-menu-item').click();

  // Step 1: Template selection - if a specific template is requested, click it
  if (templateId) {
    await selectProjectTemplate(page, templateId);
  }
  // Otherwise use the default selected template (novel-empty)

  // Click Next to proceed to step 2
  const nextButton = page.getByRole('button', { name: /next/i });
  await nextButton.waitFor({ state: 'visible' });
  await nextButton.click();

  // Step 2: Fill in project details
  await page.waitForSelector('input[data-testid="project-title-input"]', {
    state: 'visible',
  });

  await page.fill('input[data-testid="project-title-input"]', projectTitle);
  await page.fill('input[data-testid="project-slug-input"]', projectSlug);

  if (description) {
    await page.fill(
      'textarea[data-testid="project-description-input"]',
      description
    );
  }

  // Submit the form
  await page.click('button[data-testid="create-project-button"]');

  // Wait for navigation to the new project page
  await page.waitForURL(url => url.pathname.endsWith(`/${projectSlug}`));

  // Dismiss the "Project created successfully!" toast so it doesn't
  // appear in screenshots or interfere with subsequent interactions.
  await dismissToastIfPresent(page);
}

/**
 * Navigate from a project route to Settings > Tags and wait for the tab root.
 */
export async function openTagsTab(
  page: Page,
  projectSlug: string
): Promise<void> {
  await page.goto(`/demouser/${projectSlug}/settings`);
  await page.getByTestId('settings-tab-content').waitFor({ state: 'visible' });

  await page.getByTestId('nav-tags').click();
  await page.getByTestId('tags-tab').waitFor({ state: 'visible' });
}

/**
 * Open the tag edit/create dialog and wait for its content root.
 */
export async function openTagDialog(page: Page): Promise<void> {
  await page.getByTestId('new-tag-button').click();
  await page.getByTestId('tag-dialog-content').waitFor({ state: 'visible' });
}

/**
 * Fill tag dialog fields and optionally choose icon/color options by index.
 */
export async function fillTagDialog(
  page: Page,
  name: string,
  iconIndex: number = 0,
  colorIndex: number = 0
): Promise<void> {
  const nameInput = page.getByTestId('tag-name-input');
  await expect(nameInput).toBeVisible();
  await nameInput.fill(name);
  await expect(nameInput).toHaveValue(name);
  // Wait for Angular to update the preview chip (confirms signal is set)
  await expect(
    page.locator('mat-dialog-content .preview-chip span').last()
  ).not.toHaveText('Tag Name');

  const iconOption = page.getByTestId(`tag-icon-option-${iconIndex}`);
  if (await iconOption.isVisible().catch(() => false)) {
    await iconOption.click();
  }

  const colorOption = page.getByTestId(`tag-color-option-${colorIndex}`);
  if (await colorOption.isVisible().catch(() => false)) {
    await colorOption.click();
  }

  // Wait for Angular to enable the save button
  await expect(page.getByTestId('tag-dialog-save')).toBeEnabled();
}

/** Export the project whose settings are open, and read the archive. */
export async function exportProjectArchive(page: Page): Promise<JSZip> {
  await page.getByTestId('nav-actions').click();
  const downloading = page.waitForEvent('download');
  await page.getByTestId('export-project-button').click();
  const path = await (await downloading).path();
  return JSZip.loadAsync(await readFile(path));
}

/**
 * Dismiss the Material snackbar toast if one is present.
 * Silently no-ops if no toast is visible.
 */
export async function dismissToastIfPresent(page: Page): Promise<void> {
  try {
    const toast = page.locator('mat-snack-bar-container');
    await toast.waitFor({ state: 'visible', timeout: 2_000 });
    await toast.getByRole('button').click({ timeout: 2_000 });
  } catch {
    // No toast present or timed out — that's fine
  }
}

/**
 * Open a project from the home grid.
 *
 * Clicking a card does not open it: the cover is lifted out and shown beside
 * the project's details, and a second, deliberate press takes you in. Tests
 * that just want to be inside the project go through this.
 *
 * `card` defaults to the first one in the grid; pass a locator to pick
 * another.
 */
export async function openProjectFromGrid(
  page: Page,
  card?: Locator
): Promise<void> {
  const target = card ?? page.getByTestId('project-card').first();
  await target.click();
  await page.getByTestId('cover-open-begin').click();
}

/**
 * Expand a project-tree folder by name. Open folders are remembered per
 * device, so after a reload or on re-entering a project a folder may already
 * be open, and clicking it again would collapse it.
 */
export async function expandTreeFolder(
  page: Page,
  name: string
): Promise<void> {
  const folder = page.getByTestId(`element-${name}`);
  await expect(folder).toBeVisible();
  if ((await folder.getAttribute('aria-expanded')) !== 'true') {
    await page.locator(`[data-expand-folder="${name}"]`).click();
  }
  await expect(folder).toHaveAttribute('aria-expanded', 'true');
}

/**
 * Add a prose or canvas tab to the open template and return its generated key.
 */
export async function addTemplateContentTab(
  page: Page,
  label: string,
  type: 'prose' | 'canvas'
): Promise<string> {
  const added = page.locator('[data-testid^="nav-tab_"]');
  const before = await added.count();
  await page.getByTestId('add-tab-button').click();
  await expect(added).toHaveCount(before + 1);
  const navId = (await added.last().getAttribute('data-testid')) ?? '';
  const key = navId.replace('nav-', '');
  await added.last().click();

  await page.getByTestId(`tab-label-input-${key}`).fill(label);
  await page.getByTestId(`tab-label-input-${key}`).blur();
  await page.getByTestId(`tab-type-select-${key}`).click();
  await page.getByTestId(`tab-type-option-${type}`).click();
  await expect(page.getByTestId('content-tab-note')).toBeVisible();
  await expect(page.getByTestId(`add-field-${key}`)).toHaveCount(0);
  await expect(page.getByTestId(`nav-${key}`)).toContainText(label);
  return key;
}

/** Open the Character template of the open project in the template editor. */
export async function openCharacterTemplate(page: Page): Promise<void> {
  await page.getByTestId('sidebar-settings-button').click();
  await page.waitForURL(/\/settings$/);
  await page.getByTestId('nav-templates').click();
  await page
    .getByTestId('template-card')
    .filter({ hasText: 'Character' })
    .first()
    .getByTestId('edit-template-button')
    .click();
  await expect(page.getByTestId('template-editor-page')).toBeVisible();
}

/**
 * Paste what another program put on the clipboard. The browser cleans the HTML
 * that a page puts there itself, so Word's can't get in that way.
 */
export async function pasteHtml(chapter: Locator, html: string): Promise<void> {
  await chapter.evaluate((element, copied) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/html', copied);
    element.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData,
        bubbles: true,
        cancelable: true,
      })
    );
  }, html);
}
