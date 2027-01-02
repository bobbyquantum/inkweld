/** A browser that can't open a database may never say so. */
const OPEN_LIMIT_MS = 15_000;

/** Rejects when the browser doesn't answer. What it opens later is closed. */
export function openInTime<T extends IDBDatabase | null>(
  opening: Promise<T>
): Promise<T> {
  return new Promise((resolve, reject) => {
    const limit = AbortSignal.timeout(OPEN_LIMIT_MS);
    const giveUp = () => {
      reject(new Error('The browser did not answer in time'));
      opening.then(db => db?.close()).catch(() => undefined);
    };
    limit.addEventListener('abort', giveUp);
    opening
      .then(resolve, reject)
      .finally(() => limit.removeEventListener('abort', giveUp));
  });
}

/**
 * Resolves when a transaction is complete, and what it wrote is stored. The
 * success of a single request doesn't tell: the browser can still find that
 * there is no room.
 */
export function whenComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('The transaction was aborted'));
  });
}

/**
 * Has the browser store at once what a transaction was asked to write, and
 * resolves like `whenComplete()`. By itself the browser first waits until the
 * page has seen the answers. If the window is closed or loaded anew meanwhile,
 * it stores nothing: the last letters that were typed would be missing.
 *
 * The transaction takes no more requests after this.
 */
export function commit(transaction: IDBTransaction): Promise<void> {
  transaction.commit();
  return whenComplete(transaction);
}
