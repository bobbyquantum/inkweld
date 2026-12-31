/**
 * What the helpers of the project's Durable Object use of its storage, and how
 * they read rows of any size without filling the isolate, which has 128 MB for
 * everything.
 *
 * Pure (no `cloudflare:workers` import) so it runs under Bun's test runner.
 */

import { forEachPage } from '@inkweld/async';

/**
 * Bytes as persisted by `put`. New writes store a `Uint8Array` (compact BLOB);
 * rows written by older builds are a `number[]`. Both are array-like, so
 * `new Uint8Array(value)` reconstructs the frame from either shape — which is
 * what makes the storage-format change backward compatible with no migration.
 */
export type StoredBytes = number[] | Uint8Array;

/**
 * The slice of `DurableObjectState.storage` these helpers use. Matches the
 * Cloudflare Workers `DurableObjectStorage` contract for `get`/`list`/`put`/
 * `delete`. `list` honours `limit` + `startAfter` so callers can page a large
 * key range without materialising every value in memory at once.
 */
export interface DoStorage {
  get<T>(key: string): Promise<T | undefined>;
  list<T>(options: {
    prefix: string;
    limit?: number;
    startAfter?: string;
    /**
     * Return keys in descending order. Used to read a document's latest update
     * row (and therefore its revision token) with a single bounded `list` call
     * instead of paging the whole history.
     */
    reverse?: boolean;
  }): Promise<Map<string, T>>;
  put<T>(key: string, value: T): Promise<void>;
  delete(keys: string | string[]): Promise<void>;
  /**
   * SQLite-backed Durable Objects only (`new_sqlite_classes`). Reading `sql`
   * on a key-value-backed object throws, so treat it as optional and guarded.
   */
  readonly sql?: { readonly databaseSize: number };
}

/**
 * Largest value we store, in bytes. Cloudflare allows 8 MB for a key and its
 * value (https://developers.cloudflare.com/durable-objects/platform/limits/).
 * That limit used to be 2 MB, and still is in the runtime that this
 * repository's pinned wrangler brings along. The rest is headroom for the key
 * and for what storing adds to the bytes.
 */
export const STORED_VALUE_LIMIT = 1_900_000;

/**
 * Rows read per `list` call. All values of a page are in memory at once, and
 * `list` can't tell their sizes beforehand: six minutes of drawing left older
 * builds with 343 rows that held 113 MB. So a page is small, whatever its rows
 * hold. It costs calls, not money: rows are billed one by one.
 */
export const LIST_PAGE_SIZE = 8;

/** Coerce a persisted value (legacy `number[]` or current `Uint8Array`) to bytes. */
export function toBytes(value: StoredBytes): Uint8Array {
  return value instanceof Uint8Array ? value : new Uint8Array(value);
}

/**
 * Page every key under `prefix` in ascending order, invoking `onPage` with each
 * page (bounded to {@link LIST_PAGE_SIZE} values live at a time so a document
 * with a huge history never materialises every value into the isolate heap).
 * Returns the total number of rows read.
 */
export async function pagePrefix(
  storage: DoStorage,
  prefix: string,
  onPage: (page: Map<string, StoredBytes>) => Promise<void> | void
): Promise<number> {
  let total = 0;
  // Each page starts after the previous one's last key, so pages are
  // necessarily fetched one at a time.
  await forEachPage<Map<string, StoredBytes>, string>(
    async (startAfter) => {
      const page = await storage.list<StoredBytes>({
        prefix,
        limit: LIST_PAGE_SIZE,
        ...(startAfter ? { startAfter } : {}),
      });
      let next: string | undefined;
      if (page.size >= LIST_PAGE_SIZE) {
        // `list` returns keys in ascending order; the last key is the page max.
        let lastKey = '';
        for (const key of page.keys()) lastKey = key;
        next = lastKey;
      }
      return { page, next };
    },
    async (page) => {
      if (page.size === 0) return;
      total += page.size;
      await onPage(page);
    }
  );
  return total;
}
