/**
 * Whether an error, or one that led to it, says that the browser has no room
 * for what it was to store.
 */
export function isStorageFull(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { name, cause, details } = error as {
    name?: unknown;
    cause?: unknown;
    details?: unknown;
  };
  return (
    name === 'QuotaExceededError' ||
    isStorageFull(cause) ||
    isStorageFull(details)
  );
}
