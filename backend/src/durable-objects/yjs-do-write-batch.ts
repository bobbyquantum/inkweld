/**
 * Batches the update rows the Yjs Durable Object writes for one document.
 *
 * Every row written costs the same ($1.00 per million on SQLite-backed
 * Durable Objects, whatever its size), and the shared doc emits one sync
 * update frame per Yjs transaction: about one per keystroke while someone
 * types. Writing each frame as its own row made rows written the largest
 * storage cost of an editing session.
 *
 * The scheme is the one y-durableobjects 2.x uses for its own storage:
 *  - an update that follows a pause is written at once, and opens a window
 *    of {@link WRITE_BATCH_INTERVAL_MS};
 *  - updates during the window are collected, and when it ends they are
 *    merged (`Y.mergeUpdates`) into one frame, written as one row, and a new
 *    window opens;
 *  - a window that ends with nothing collected closes.
 *
 * So a steady typist costs about one row a second, and a single edit costs
 * one row, written immediately. Clients always receive every update at once;
 * only the write to storage waits.
 *
 * The stored format is unchanged: a merged row is a sync update frame like
 * any other, so `loadAndReplay`, compaction, revision tokens and older builds
 * read it as before.
 *
 * What is at risk: the updates collected in the current window, if the object
 * crashes or restarts before the window ends. A client that had them sends
 * them again when it reconnects (the server's sync step 1 asks for whatever
 * it is missing). Writes that no client holds (HTTP and MCP edits) are
 * flushed before the request is answered, so they are never at risk. The
 * pending timer keeps the object from hibernating until the window ends.
 */

import { createDecoder, readVarUint, readVarUint8Array } from 'lib0/decoding';
import { createEncoder, toUint8Array, writeVarUint } from 'lib0/encoding';
import { writeUpdate } from 'y-protocols/sync';
import * as Y from 'yjs';
import { Y_MESSAGE_SYNC, isSyncUpdateFrame } from '../utils/yjs-document-utils';

/**
 * How long updates are collected after a write. y-durableobjects 2.x's
 * default: shorter writes more rows in busy documents; longer puts more edits
 * at risk on a crash, and the timer keeps the object awake (billed duration)
 * for longer after the last edit.
 */
export const WRITE_BATCH_INTERVAL_MS = 1000;

/** The Yjs update inside a sync update frame (`0, 2, varUint8Array`). */
function updateOfFrame(frame: Uint8Array): Uint8Array {
  const decoder = createDecoder(frame);
  readVarUint(decoder); // message type: sync
  readVarUint(decoder); // sync sub-type: update
  return readVarUint8Array(decoder);
}

/**
 * Merge sync update frames into one sync update frame carrying the merged
 * update. A single frame is returned as it is.
 */
export function mergeUpdateFrames(frames: readonly Uint8Array[]): Uint8Array {
  if (frames.length === 1) return frames[0];
  const merged = Y.mergeUpdates(frames.map(updateOfFrame));
  const encoder = createEncoder();
  writeVarUint(encoder, Y_MESSAGE_SYNC);
  writeUpdate(encoder, merged);
  return toUint8Array(encoder);
}

export interface DocWriteBatchOptions {
  intervalMs?: number;
  /** Timer functions, replaceable in tests. */
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** Called when merging frames fails; the frames are then written one by one. */
  onMergeError?: (error: unknown) => void;
}

export class DocWriteBatch {
  private pending: Uint8Array[] = [];
  private timer: unknown = null;
  private writes: Promise<void> = Promise.resolve();
  private disposed = false;
  private readonly intervalMs: number;
  private readonly setTimer: (callback: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly onMergeError: (error: unknown) => void;

  /**
   * @param write Writes one frame as one row. Must not reject: it runs
   *   detached from any request, so it handles its own errors.
   */
  constructor(
    private readonly write: (frame: Uint8Array) => Promise<void>,
    options: DocWriteBatchOptions = {}
  ) {
    this.intervalMs = options.intervalMs ?? WRITE_BATCH_INTERVAL_MS;
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer =
      options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.onMergeError = options.onMergeError ?? (() => {});
  }

  /** True while updates are waiting for the window to end. */
  get hasPending(): boolean {
    return this.pending.length > 0;
  }

  /**
   * Take a frame from the shared doc's notify stream. Anything but a sync
   * update frame (a sync step 2 reply, awareness) is ignored, as `persist`
   * would ignore it.
   */
  add(frame: Uint8Array): void {
    if (this.disposed || !isSyncUpdateFrame(frame)) return;
    if (this.timer === null) {
      this.enqueue([frame]);
      this.openWindow();
      return;
    }
    this.pending.push(frame);
  }

  /**
   * Write what is collected now and close the window. Resolves once every
   * write started so far, this one included, has finished.
   */
  flush(): Promise<void> {
    this.closeWindow();
    this.writePending();
    return this.writes;
  }

  /** Drop what is collected without writing it (the project is deleted). */
  dispose(): void {
    this.closeWindow();
    this.pending = [];
    this.disposed = true;
  }

  private openWindow(): void {
    this.timer = this.setTimer(() => {
      this.timer = null;
      if (this.pending.length === 0) return;
      this.writePending();
      this.openWindow();
    }, this.intervalMs);
  }

  private closeWindow(): void {
    if (this.timer === null) return;
    this.clearTimer(this.timer);
    this.timer = null;
  }

  private writePending(): void {
    if (this.pending.length === 0) return;
    const frames = this.pending;
    this.pending = [];
    this.enqueue(frames);
  }

  /** Chain the write after the ones before it, so they finish in order. */
  private enqueue(frames: Uint8Array[]): void {
    let rows: Uint8Array[];
    try {
      rows = [mergeUpdateFrames(frames)];
    } catch (error) {
      this.onMergeError(error);
      rows = frames;
    }
    for (const row of rows) {
      this.writes = this.writes.then(() => this.write(row));
    }
  }
}
