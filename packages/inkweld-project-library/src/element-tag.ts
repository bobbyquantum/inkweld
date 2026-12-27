/**
 * The element a stored tag assignment (`elementTags`) belongs to, as its bare
 * id. The document editor of builds up to 1.0.0-beta.11 stored
 * `username:slug:elementId` instead, and windows still on such a build go on
 * doing so, so every reader of the list has to go through this. Only the last
 * part counts: the rest can name an address the project no longer has.
 *
 * Rows come from a shared document, so one without a proper id must not keep
 * the other tags from being read.
 */
export function taggedElementId(storedId: string): string {
  const parts = typeof storedId === 'string' ? storedId.split(':') : [];
  return parts.length === 3 ? parts[2] : storedId;
}
