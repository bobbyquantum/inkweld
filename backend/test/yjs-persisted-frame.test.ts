import { describe, expect, it } from 'bun:test';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import { applyPersistedFrame } from '../src/utils/yjs-persisted-frame';
import { Y_MESSAGE_AWARENESS, Y_MESSAGE_SYNC } from '../src/utils/yjs-document-utils';
import type { DoStorage } from '../src/durable-objects/do-storage';
import { YjsDocStorage, type StorageLogger } from '../src/durable-objects/yjs-do-storage';

function syncFrame(write: (encoder: encoding.Encoder) => void): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, Y_MESSAGE_SYNC);
  write(encoder);
  return encoding.toUint8Array(encoder);
}

function updateFrame(text: string): Uint8Array {
  const source = new Y.Doc();
  source.getText('t').insert(0, text);
  return syncFrame((e) => syncProtocol.writeUpdate(e, Y.encodeStateAsUpdate(source)));
}

/** A frame that decodes, carrying an update Yjs refuses to apply. */
const refusedUpdateFrame = syncFrame((e) => syncProtocol.writeUpdate(e, new Uint8Array([1, 2, 3])));

const throwOnApplyError = (err: unknown) => {
  throw err;
};

describe('applyPersistedFrame', () => {
  it('applies update and sync step 2 frames', () => {
    const doc = new Y.Doc();
    applyPersistedFrame(doc, updateFrame('hello'), throwOnApplyError);

    const other = new Y.Doc();
    other.getText('t').insert(0, ' world');
    const step2 = syncFrame((e) =>
      syncProtocol.writeSyncStep2(e, other, Y.encodeStateVector(new Y.Doc()))
    );
    applyPersistedFrame(doc, step2, throwOnApplyError);

    expect(doc.getText('t').toString()).toContain('hello');
    expect(doc.getText('t').toString()).toContain('world');
  });

  it('ignores a sync step 1 and non-sync frames', () => {
    const doc = new Y.Doc();
    const updates: Uint8Array[] = [];
    doc.on('update', (u: Uint8Array) => updates.push(u));

    applyPersistedFrame(
      doc,
      syncFrame((e) => syncProtocol.writeSyncStep1(e, new Y.Doc())),
      throwOnApplyError
    );
    applyPersistedFrame(doc, new Uint8Array([Y_MESSAGE_AWARENESS, 1, 0]), throwOnApplyError);

    expect(updates).toEqual([]);
  });

  it('throws when the frame cannot be decoded', () => {
    const truncated = updateFrame('hello').slice(0, 3);
    expect(() => applyPersistedFrame(new Y.Doc(), truncated, throwOnApplyError)).toThrow();
  });

  it('throws on an unknown sync sub-type', () => {
    const frame = syncFrame((e) => {
      encoding.writeVarUint(e, 7);
      encoding.writeVarUint8Array(e, new Uint8Array([0]));
    });
    expect(() => applyPersistedFrame(new Y.Doc(), frame, throwOnApplyError)).toThrow(
      'Unknown sync message type: 7'
    );
  });

  it('reports an update Yjs refuses instead of throwing', () => {
    const errors: unknown[] = [];
    applyPersistedFrame(new Y.Doc(), refusedUpdateFrame, (err) => errors.push(err));
    expect(errors).toHaveLength(1);
  });
});

describe('loadAndReplay with applyPersistedFrame', () => {
  const logger: StorageLogger = { debug: () => {}, warn: () => {}, error: () => {} };

  function memoryStorage(entries: Map<string, Uint8Array>): DoStorage {
    return {
      get: <T>(key: string) => Promise.resolve(entries.get(key) as T | undefined),
      list: <T>(opts: { prefix: string; limit?: number; startAfter?: string }) => {
        const keys = [...entries.keys()]
          .filter((k) => k.startsWith(opts.prefix) && (!opts.startAfter || k > opts.startAfter))
          .sort()
          .slice(0, opts.limit);
        return Promise.resolve(new Map(keys.map((k) => [k, entries.get(k) as T])));
      },
      put: <T>(key: string, value: T) => {
        entries.set(key, value as Uint8Array);
        return Promise.resolve();
      },
      delete: (keys: string | string[]) => {
        for (const k of Array.isArray(keys) ? keys : [keys]) entries.delete(k);
        return Promise.resolve();
      },
    };
  }

  it('keeps a row whose update Yjs refuses, and purges one that does not decode', async () => {
    const good = 'doc:d:update:1:00000000';
    const refused = 'doc:d:update:1:00000001';
    const truncated = 'doc:d:update:1:00000002';
    const entries = new Map<string, Uint8Array>([
      [good, updateFrame('kept')],
      [refused, refusedUpdateFrame],
      [truncated, updateFrame('lost').slice(0, 3)],
    ]);
    const doc = new Y.Doc();
    const applyErrors: unknown[] = [];

    const result = await new YjsDocStorage(memoryStorage(entries), logger).loadAndReplay('d', {
      applySnapshot: (bytes) => Y.applyUpdate(doc, bytes),
      applyFrame: (frame) => applyPersistedFrame(doc, frame, (err) => applyErrors.push(err)),
    });

    expect(doc.getText('t').toString()).toBe('kept');
    expect(applyErrors).toHaveLength(1);
    expect(result.corruptedKeys).toEqual([truncated]);
    expect([...entries.keys()]).toEqual([good, refused]);
  });
});
