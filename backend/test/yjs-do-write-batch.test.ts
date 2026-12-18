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

/** A clock and timers that only move when the test says so. */
function manualTimers() {
  let next = 1;
  let now = 0;
  const timers = new Map<number, { callback: () => void; at: number }>();
  return {
    now: () => now,
    setTimer: (callback: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { callback, at: now + ms });
      return id;
    },
    clearTimer: (handle: unknown) => {
      timers.delete(handle as number);
    },
    get active() {
      return timers.size;
    },
    /** Delays of the timers now set, from the current time. */
    get delays() {
      return [...timers.values()].map((t) => t.at - now);
    },
    /** Move the clock and fire the timers that are due. */
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers.entries()]) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.callback();
        }
      }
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
    { setTimer: timers.setTimer, clearTimer: timers.clearTimer, now: timers.now }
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
  it('writes an update after a pause at once, and sets no timer', async () => {
    const { timers, rows, batch } = setup();
    batch.add(writer().type('a'));

    expect(timers.active).toBe(0);
    await batch.flush();
    expect(rows).toHaveLength(1);
    expect(replay(rows)).toBe('a');
  });

  it('writes edits spaced more than the interval apart one by one, with no timer', async () => {
    const { timers, rows, batch } = setup();
    const w = writer();
    for (const c of 'abc') {
      batch.add(w.type(c));
      expect(timers.active).toBe(0);
      timers.advance(WRITE_BATCH_INTERVAL_MS);
    }
    await batch.flush();
    expect(rows).toHaveLength(3);
  });

  it('holds the updates that follow a write until the interval has passed, then writes one row', async () => {
    const { timers, rows, batch } = setup();
    const w = writer();

    batch.add(w.type('h'));
    timers.advance(300);
    for (const c of 'ello') batch.add(w.type(c));
    expect(batch.hasPending).toBe(true);
    expect(timers.delays).toEqual([WRITE_BATCH_INTERVAL_MS - 300]);

    timers.advance(WRITE_BATCH_INTERVAL_MS - 300);
    expect(timers.active).toBe(0);
    await batch.flush();
    expect(rows).toHaveLength(2);
    expect(replay(rows)).toBe('hello');
    expect(replay([rows[1]])).toBe('');
  });

  it('writes about one row per interval while updates keep coming, and ends with no timer', async () => {
    const { timers, rows, batch } = setup();
    const w = writer();

    // 100 ms between keystrokes for 3 seconds.
    for (let i = 0; i < 30; i++) {
      batch.add(w.type('b'));
      timers.advance(100);
    }
    timers.advance(WRITE_BATCH_INTERVAL_MS);
    await batch.flush();

    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows.length).toBeLessThanOrEqual(4);
    expect(timers.active).toBe(0);
    expect(replay(rows)).toBe('b'.repeat(30));
  });

  it('flush writes what is held, cancels the timer, and waits for the writes', async () => {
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
      { setTimer: timers.setTimer, clearTimer: timers.clearTimer, now: timers.now }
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

  it('holds an update that follows a flush by less than the interval', () => {
    const { timers, batch } = setup();
    const w = writer();
    batch.add(w.type('a'));
    void batch.flush();
    batch.add(w.type('b'));
    expect(batch.hasPending).toBe(true);
    expect(timers.active).toBe(1);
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

  it('dispose drops what is held and ignores later updates', async () => {
    const { timers, rows, batch } = setup();
    const w = writer();
    batch.add(w.type('a'));
    batch.add(w.type('b'));
    batch.dispose();
    timers.advance(WRITE_BATCH_INTERVAL_MS);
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
        now: timers.now,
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
