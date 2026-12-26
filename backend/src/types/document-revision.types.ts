/**
 * Per-document revision tokens used by the bulk-sync manifest.
 *
 * A revision is an **opaque** token that changes whenever the server's stored
 * copy of a document changes (and must not change otherwise). A client that
 * last synced revision `R` and has no local edits can skip a document whose
 * current revision is still `R`, without opening a WebSocket for it.
 *
 * A token must not come back either, not even when the store was lost or an
 * older backup was put in its place: a client takes the token it noted as proof
 * that the server still has what the client has.
 *
 * The token is deliberately not interpreted by the client — each runtime picks
 * the cheapest value it can read:
 *  - Bun/LevelDB: the clock and a hash of the document's newest update (read
 *    with a single reverse LevelDB scan).
 *  - Cloudflare: the newest persisted `update:*` row key, or — once compaction
 *    has removed every update row — a unique marker written with the snapshot.
 */
export interface DocumentRevisionEntry {
  documentId: string;
  /**
   * Latest revision token for the document, or `null` when the document has
   * never been written to server storage (nothing to pull).
   */
  revision: string | null;
  /**
   * Set when the revision could not be determined. Clients must treat such a
   * document as needing a sync rather than skipping it — an unreadable
   * revision is not the same as "unchanged".
   */
  unknown?: boolean;
}

/** The bulk-sync manifest of one project. */
export interface DocumentManifest {
  /**
   * Every document the project has: the tree, the chapters and the
   * worldbuilding entries, those in the Trash too. Older servers list only the
   * chapters outside the Trash, which a client can tell from the missing tree.
   */
  documents: DocumentRevisionEntry[];
  /**
   * Documents whose latest changes are only in the server's memory, because
   * writing them failed: the tree and worldbuilding entries, too. A client
   * gets them back when it asks for the document, but must not call them
   * saved. Undefined when the server can't tell.
   */
  unsaved?: string[];
}
