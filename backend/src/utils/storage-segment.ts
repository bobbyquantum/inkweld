/**
 * Whether `value` can be one segment of a storage path or key. Usernames,
 * project slugs and slot keys are joined into paths on disk and keys in R2
 * (`<username>/<slug>/<file>`, `avatars/<username>.png`, …), so a segment may
 * not be empty or contain a separator (`/`, `\`), `..` or NUL. Both storage
 * adapters apply this one rule.
 */
export function isStorageSegment(value: string): boolean {
  return (
    value.length > 0 &&
    !value.includes('/') &&
    !value.includes('\\') &&
    !value.includes('..') &&
    !value.includes('\0')
  );
}

/**
 * Whether `name` is a file in the media area of a project: a single path
 * segment that is not hidden. The project's other data shares its storage
 * directory (published files in `published/`, the documents in `.yjs/`) and
 * has its own access rules, so a name that comes from a client or from shared
 * project data is checked with this before the file is read. Names a client
 * may write are narrower still (`sanitizeUploadFilename`).
 */
export function isProjectMediaName(name: string): boolean {
  return isStorageSegment(name) && !name.startsWith('.');
}
