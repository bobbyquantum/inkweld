import { describe, expect, it } from 'bun:test';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import {
  DocWriteBatch,
  WRITE_BATCH_INTERVAL_MS,
  mergeUpdateFrames,
} from '../src/durable-objects/yjs-do-write-batch';
import * as decoding from 'lib0/decoding';

/** Timers that only fire when the test says so. */
function manualTimers() {
  let next = 1;
  const timers = new Map<number, { callback: () => void; ms: number }>();
  return {
    setTimer: (callback: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { callback, ms });
      return id;
    },
    clearTimer: (handle: unknown) => {
      timers.delete(handle as number);
    },
    get active() {
      return timers.size;
    },
    get intervals() {
      return [...timers.values()].map((t) => t.ms);
    },
    /** Fire every timer set so far (the ones they set wait for the next call). */
    fire() {
      const due = [...timers.entries()];
      for (const [id] of due) timers.delete(id);
      for (const [, timer] of due) timer.callback();
    },
  };
}

/** A writer doc whose every transaction is captured as a sync update frame. */
function writer() {
  const doc = new Y.Doc();
  const frames: Uint8Array[] = [];
  doc.on('update', (update: Uint8Array) => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, 0);
    syncProtocol.writeUpdate(encoder, update);
    frames.push(encoding.toUint8Array(encoder));
  });
  return {
    doc,
    /** Type one character and return its frame. */
    type(char: string): Uint8Array {
      doc.getText('t').insert(doc.getText('t').length, char);
      return frames[frames.length - 1];
    },
  };
}

function setup() {
  const timers = manualTimers();
  const rows: Uint8Array[] = [];
  const batch = new DocWriteBatch(
    (frame) => {
      rows.push(frame);
      return Promise.resolve();
    },
    { setTimer: timers.setTimer, clearTimer: timers.clearTimer }
  );
  return { timers, rows, batch };
}

/** Replay rows into a fresh doc, as loadAndReplay does. */
function replay(rows: Uint8Array[]): string {
  const doc = new Y.Doc();
  for (const row of rows) {
    const decoder = decoding.createDecoder(row);
    decoding.readVarUint(decoder); // sync
    syncProtocol.readSyncMessage(decoder, encoding.createEncoder(), doc, null);
  }
  return doc.getText('t').toString();
}

describe('DocWriteBatch', () => {
  it('writes an update that follows a pause at once and opens a window', async () => {
    const { timers, rows, batch } = setup();
    batch.add(writer().type('a'));
    await batch.flush();

    expect(rows).toHaveLength(1);
    expect(replay(rows)).toBe('a');
  });

  it('opens a window of WRITE_BATCH_INTERVAL_MS', () => {
    const { timers, batch } = setup();
    batch.add(writer().type('a'));
    expect(timers.intervals).toEqual([WRITE_BATCH_INTERVAL_MS]);
  });

  it('merges the updates of a window into one row when it ends', async () => {
    const { timers, rows, batch } = setup();
    const w = writer();

    batch.add(w.type('h'));
    for (const c of 'ello') batch.add(w.type(c));
    expect(batch.hasPending).toBe(true);
    timers.fire();
    await batch.flush();

    expect(rows).toHaveLength(2);
    expect(replay(rows)).toBe('hello');
    expect(replay([rows[1]])).toBe('');
  });

  it('keeps writing one row per window while updates keep coming', async () => {
    const { timers, rows, batch } = setup();
    const w = writer();

    batch.add(w.type('a'));
    for (let window = 0; window < 3; window++) {
      for (let i = 0; i < 10; i++) batch.add(w.type('b'));
      timers.fire();
    }
    timers.fire(); // a window with nothing in it closes
    await batch.flush();

    expect(rows).toHaveLength(4);
    expect(timers.active).toBe(0);
    expect(replay(rows)).toBe('a' + 'b'.repeat(30));
  });

  it('writes the next update at once after a window closed empty', async () => {
    const { timers, rows, batch } = setup();
    const w = writer();

    batch.add(w.type('a'));
    timers.fire();
    expect(timers.active).toBe(0);
    batch.add(w.type('b'));

    // Not held for a window: already on its way, with a new window open.
    expect(batch.hasPending).toBe(false);
    expect(timers.active).toBe(1);
    await batch.flush();
    expect(rows).toHaveLength(2);
  });

  it('flush writes what is collected, closes the window, and waits for the writes', async () => {
    const timers = manualTimers();
    const rows: Uint8Array[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const batch = new DocWriteBatch(
      async (frame) => {
        await gate;
        rows.push(frame);
      },
      { setTimer: timers.setTimer, clearTimer: timers.clearTimer }
    );
    const w = writer();
    batch.add(w.type('a'));
    batch.add(w.type('b'));

    let flushed = false;
    const done = batch.flush().then(() => {
      flushed = true;
    });
    expect(timers.active).toBe(0);
    expect(batch.hasPending).toBe(false);
    await Promise.resolve();
    expect(flushed).toBe(false);

    release();
    await done;
    expect(rows).toHaveLength(2);
    expect(replay(rows)).toBe('ab');
  });

  it('ignores frames that are not sync updates', async () => {
    const { timers, rows, batch } = setup();
    const step2 = encoding.createEncoder();
    encoding.writeVarUint(step2, 0);
    syncProtocol.writeSyncStep2(step2, new Y.Doc());
    batch.add(encoding.toUint8Array(step2));
    batch.add(new Uint8Array([1, 0]));
    await batch.flush();

    expect(rows).toEqual([]);
    expect(timers.active).toBe(0);
  });

  it('dispose drops what is collected and ignores later updates', async () => {
    const { timers, rows, batch } = setup();
    const w = writer();
    batch.add(w.type('a'));
    batch.add(w.type('b'));
    batch.dispose();
    batch.add(w.type('c'));
    await batch.flush();

    expect(rows).toHaveLength(1);
    expect(timers.active).toBe(0);
  });

  it('writes the frames one by one when they cannot be merged', async () => {
    const timers = manualTimers();
    const rows: Uint8Array[] = [];
    const errors: unknown[] = [];
    const batch = new DocWriteBatch(
      (frame) => {
        rows.push(frame);
        return Promise.resolve();
      },
      {
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
        onMergeError: (e) => errors.push(e),
      }
    );
    const w = writer();
    batch.add(w.type('a'));
    const broken = new Uint8Array([0, 2, 5, 1]); // claims 5 bytes, has 1
    batch.add(w.type('b'));
    batch.add(broken);
    await batch.flush();

    expect(errors).toHaveLength(1);
    expect(rows).toHaveLength(3);
  });
});

describe('mergeUpdateFrames', () => {
  it('returns a single frame as it is', () => {
    const frame = writer().type('a');
    expect(mergeUpdateFrames([frame])).toBe(frame);
  });

  it('produces a sync update frame with the merged content', () => {
    const w = writer();
    const merged = mergeUpdateFrames([w.type('x'), w.type('y'), w.type('z')]);
    expect([merged[0], merged[1]]).toEqual([0, 2]);
    expect(replay([merged])).toBe('xyz');
  });
});
