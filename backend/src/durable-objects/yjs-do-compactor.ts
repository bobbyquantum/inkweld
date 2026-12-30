/**
 * Decides when the update rows of a loaded document are merged into a snapshot
 * (`YjsDocStorage.compact`), and sees to it that one is written at a time.
 *
 * Every load reads the snapshot and all rows written since, and all of that has
 * to fit into the isolate. So the rows are counted by their number and by their
 * size: a drawing can store more in ten rows than a chapter in a year.
 *
 * Pure (no Yjs and no `cloudflare:workers` import) so it runs under Bun's test
 * runner.
 */

import type { LoadResult } from './yjs-do-storage';

/** Rows after which a document gets a new snapshot. */
export const COMPACT_ROWS = 50;

/** Bytes in rows after which a document gets a new snapshot. */
export const COMPACT_BYTES = 8 * 1024 * 1024;

export class DocCompactor {
  /** The stored rows that the next snapshot takes the place of. */
  private rowKeys: string[] = [];
  /** Rows and bytes that were stored since the latest compaction began. */
  private rows = 0;
  private bytes = 0;
  /** The compaction that was asked for last. */
  private latest: Promise<void> = Promise.resolve();
  /** The one whose turn hasn't come yet. It will hold all that is stored until then. */
  private waiting: Promise<void> | null = null;

  /**
   * @param storeSnapshot Writes the document as its snapshot and deletes the
   *   rows with the given keys, which it contains. Resolves with those of them
   *   that are still stored. Must not reject: nobody waits for most
   *   compactions, so it handles its own errors.
   */
  constructor(private readonly storeSnapshot: (rowKeys: string[]) => Promise<string[]>) {}

  /**
   * The document was loaded from storage. What was found beside its snapshot
   * counts like rows that are written now.
   *
   * Without a snapshot one row is enough for the first: what a browser sends to
   * a document that was blank here is all of it, in far fewer than
   * {@link COMPACT_ROWS} rows.
   */
  loaded({ hadSnapshot, incrementalKeys, incrementalBytes }: LoadResult): void {
    this.rowKeys = incrementalKeys;
    this.rows = incrementalKeys.length + (hadSnapshot ? 0 : COMPACT_ROWS - 1);
    this.bytes = incrementalBytes;
    this.compactWhenDue();
  }

  /** An update was stored as a row. */
  stored(rowKey: string, bytes: number): void {
    this.rowKeys.push(rowKey);
    this.rows++;
    this.bytes += bytes;
    this.compactWhenDue();
  }

  /**
   * Write a snapshot, whether one is due or not. Resolves once one that holds
   * the document as it is now has been written, or has failed.
   */
  compact(): Promise<void> {
    if (!this.waiting) {
      this.waiting = this.latest.then(() => this.run());
      this.latest = this.waiting;
    }
    return this.waiting;
  }

  /** Resolves once no compaction is running or waiting. */
  finished(): Promise<void> {
    return this.latest;
  }

  private compactWhenDue(): void {
    if (this.rows >= COMPACT_ROWS || this.bytes >= COMPACT_BYTES) void this.compact();
  }

  private async run(): Promise<void> {
    this.waiting = null;
    const merged = this.rowKeys;
    this.rowKeys = [];
    this.rows = 0;
    this.bytes = 0;
    const left = await this.storeSnapshot(merged);
    this.rowKeys.push(...left);
  }
}
