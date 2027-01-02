import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';

import {
  closeLikeSystem,
  deleteDatabase,
  fakeClock,
  readRecords,
  refuseWrites,
} from '../../../testing/document-database';
import {
  type DocumentKeeper,
  DocumentPersistence,
  type HeldText,
  type PersistenceOptions,
  RECORDS_BEFORE_JOINING,
  RETRY_DELAYS_MS,
  storeHeldText,
  UnreadableDocumentError,
} from './document-persistence';

/** Let the database do what it was asked, without the time going on. */
async function idle(): Promise<void> {
  for (let i = 0; i < 40; i++) {
    await new Promise(resolve => setImmediate(resolve));
  }
}

function createKeeper(held?: HeldText) {
  return {
    heldText: vi.fn(() => held),
    hold: vi.fn((_name: string, text: HeldText) => text),
    release: vi.fn(),
    refused: vi.fn(),
    closed: vi.fn(),
  } satisfies DocumentKeeper;
}

const textOf = (doc: Y.Doc) => doc.getText('text').toJSON();
const write = (doc: Y.Doc, text: string) =>
  doc.getText('text').insert(doc.getText('text').length, text);

describe('DocumentPersistence', () => {
  const NAME = 'local:alice:novel:chapter-1';
  let keeper: ReturnType<typeof createKeeper>;
  let opened: DocumentPersistence[];

  function open(
    options?: PersistenceOptions,
    doc = new Y.Doc()
  ): DocumentPersistence {
    const persistence = DocumentPersistence.open(NAME, doc, keeper, options);
    opened.push(persistence);
    return persistence;
  }

  /** What another opening of the document finds. */
  async function storedText(): Promise<string> {
    const stored = open({ isBrief: true });
    await stored.whenSynced;
    await stored.close();
    return textOf(stored.doc);
  }

  /** What the system does to an app that is in the background. */
  function closeDatabase(persistence: DocumentPersistence): void {
    const { db } = (
      persistence as unknown as { connection: { db: IDBDatabase } }
    ).connection;
    closeLikeSystem(db);
  }

  beforeEach(async () => {
    fakeClock();
    keeper = createKeeper();
    opened = [];
    await deleteDatabase(NAME);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(opened.map(persistence => persistence.close()));
    vi.useRealTimers();
  });

  it('stores each change and has them all at the next opening', async () => {
    const first = open();
    await first.whenSynced;
    await idle();
    write(first.doc, 'Once upon ');
    write(first.doc, 'a time');
    await idle();

    expect(await storedText()).toBe('Once upon a time');
    // The empty document, and the two changes
    expect(await readRecords(NAME)).toHaveLength(3);
    expect(first.state()).toBe('stored');
    expect(first.hasUnsavedText()).toBe(false);
  });

  it('has each change stored before the page has seen an answer', async () => {
    const { doc, whenSynced } = open();
    await whenSynced;
    write(doc, 'Once upon ');
    await idle();
    const commit = vi.spyOn(IDBTransaction.prototype, 'commit');

    // The window may be closed in the next moment
    write(doc, 'a ');
    expect(commit).toHaveBeenCalledTimes(1);
    write(doc, 'time');
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it('stores what is written while the database is still being opened', async () => {
    const first = open();
    write(first.doc, 'early');
    await idle();

    expect(await storedText()).toBe('early');
  });

  it('stores what the document already had', async () => {
    const doc = new Y.Doc();
    write(doc, 'from elsewhere');
    open(undefined, doc);
    await idle();

    expect(await storedText()).toBe('from elsewhere');
  });

  it('writes nothing when a document is only read', async () => {
    const first = open();
    await first.whenSynced;
    write(first.doc, 'text');
    await idle();
    await first.close();
    const add = vi.spyOn(IDBObjectStore.prototype, 'add');

    const second = open();
    await second.whenSynced;
    await idle();
    await second.close();

    expect(textOf(second.doc)).toBe('text');
    expect(add).not.toHaveBeenCalled();
  });

  // With a database it would count as a document that is on this device
  it('makes a database for a missing document only to store something', async () => {
    const reader = open({ isBrief: true });
    await reader.whenSynced;
    expect(await indexedDB.databases()).toEqual([]);

    write(reader.doc, 'text');
    await reader.flush();
    await reader.close();

    expect(await storedText()).toBe('text');
  });

  it('can use a database that was left without its stores', async () => {
    await new Promise(resolve => {
      const request = indexedDB.open(NAME);
      request.onsuccess = () => {
        request.result.close();
        resolve(undefined);
      };
    });

    expect(await storedText()).toBe('');
    const first = open();
    await first.whenSynced;
    write(first.doc, 'text');
    await first.set('note', 1);
    await first.close();

    expect(await storedText()).toBe('text');
  });

  it('writes the whole document as one record when it is closed', async () => {
    const first = open();
    await first.whenSynced;
    await idle();
    for (const word of ['one ', 'two ', 'three']) write(first.doc, word);
    await idle();
    await first.close();

    expect(await readRecords(NAME)).toHaveLength(1);
    expect(await storedText()).toBe('one two three');
    expect(keeper.hold).not.toHaveBeenCalled();
    expect(keeper.closed).toHaveBeenCalledWith(first);
  });

  it('is closed only when the last change is stored', async () => {
    const first = open();
    await first.whenSynced;
    await idle();
    write(first.doc, 'text');
    await first.close();

    expect(await storedText()).toBe('text');
    // In case it is opened again before that, or the change is refused
    expect(keeper.hold).toHaveBeenCalledTimes(1);
    expect(keeper.release).toHaveBeenCalledTimes(1);
  });

  it('has everything stored once that was asked for', async () => {
    const writer = open({ isBrief: true });
    await writer.whenSynced;
    await writer.flush();
    // The document is empty, and here
    expect(await readRecords(NAME)).toHaveLength(1);

    write(writer.doc, 'text');
    await writer.flush();
    expect(await storedText()).toBe('text');

    // What is there already isn't stored again
    refuseWrites();
    await expect(writer.flush()).resolves.toBeUndefined();
  });

  it('closes along with the document', async () => {
    const first = open();
    await first.whenSynced;
    write(first.doc, 'text');
    first.doc.destroy();
    await first.close();

    expect(await storedText()).toBe('text');
    expect(keeper.closed).toHaveBeenCalledWith(first);
  });

  it('writes the whole document as one record after many changes', async () => {
    const first = open();
    await first.whenSynced;
    for (let i = 0; i < RECORDS_BEFORE_JOINING; i++) write(first.doc, '.');
    await idle();
    write(first.doc, '!');
    await idle();

    expect(await readRecords(NAME)).toHaveLength(2);
    expect(await storedText()).toBe('.'.repeat(RECORDS_BEFORE_JOINING) + '!');
  });

  describe('with changes that each hold the whole canvas', () => {
    const strokes = (doc: Y.Doc) => doc.getMap<string>('canvas');
    const draw = (doc: Y.Doc, stroke: number, size = 300_000) =>
      strokes(doc).set('strokes', `${stroke}`.padEnd(size, '.'));
    const sizes = async () =>
      (await readRecords(NAME)).map(record => record.byteLength);

    it('keeps no more than a few of them beside the document', async () => {
      const first = open();
      await first.whenSynced;
      let most = 0;
      for (let stroke = 1; stroke <= 12; stroke++) {
        draw(first.doc, stroke);
        await idle();
        most = Math.max(most, (await sizes()).length);
      }

      expect(most).toBeGreaterThan(2);
      expect(most).toBeLessThan(7);
      const again = open({ isBrief: true });
      await again.whenSynced;
      expect(strokes(again.doc).get('strokes')).toMatch(/^12\./);
    });

    it('puts what an earlier version left in order at the opening', async () => {
      const old = new IndexeddbPersistence(NAME, new Y.Doc());
      await old.whenSynced;
      for (let stroke = 1; stroke <= 12; stroke++) draw(old.doc, stroke);
      await idle();
      await old.destroy();
      expect(await sizes()).toHaveLength(13);

      // A look at it changes nothing
      await open({ isBrief: true }).whenSynced;
      await idle();
      expect(await sizes()).toHaveLength(13);

      const now = open();
      await now.whenSynced;
      await idle();
      expect(await sizes()).toHaveLength(1);
      expect(strokes(now.doc).get('strokes')).toMatch(/^12\./);
    });

    it('does not write a large document anew for small changes', async () => {
      const first = open();
      await first.whenSynced;
      draw(first.doc, 1, 3_000_000);
      await idle();
      for (let i = 0; i < 20; i++) write(first.doc, 'word '.repeat(20_000));
      await idle();

      expect(await sizes()).toHaveLength(21);
    });
  });

  it('keeps what another window has added meanwhile', async () => {
    const here = open();
    await here.whenSynced;
    await idle();
    const there = open();
    await there.whenSynced;
    write(there.doc, 'there');
    await idle();
    write(here.doc, 'here ');
    await here.close();

    const joined = await storedText();
    expect(joined).toContain('here ');
    expect(joined).toContain('there');
  });

  it('reads what the y-indexeddb library stored, and is read by it', async () => {
    const old = new IndexeddbPersistence(NAME, new Y.Doc());
    await old.whenSynced;
    write(old.doc, 'old ');
    await old.set('note', 1);
    await old.destroy();

    const first = open();
    await first.whenSynced;
    expect(textOf(first.doc)).toBe('old ');
    expect(await first.get('note')).toBe(1);
    write(first.doc, 'and new');
    await first.set('other', 2);
    await first.close();

    const again = new IndexeddbPersistence(NAME, new Y.Doc());
    await again.whenSynced;
    expect(textOf(again.doc)).toBe('old and new');
    expect(await again.get('other')).toBe(2);
    await again.destroy();
  });

  describe('when the browser refuses to store something', () => {
    it('stores the whole document as soon as it can', async () => {
      const first = open();
      await first.whenSynced;
      write(first.doc, 'Before. ');
      await idle();
      const full = refuseWrites();
      write(first.doc, 'Refused. ');
      await idle();
      full.mockRestore();
      write(first.doc, 'Later. ');
      await idle();
      expect(first.hasUnsavedText()).toBe(true);
      expect(first.state()).toBe('refused');

      vi.advanceTimersByTime(RETRY_DELAYS_MS[0]);
      await idle();

      expect(first.hasUnsavedText()).toBe(false);
      expect(first.state()).toBe('stored');
      expect(await storedText()).toBe('Before. Refused. Later. ');
      write(first.doc, 'After.');
      await idle();
      expect(await storedText()).toBe('Before. Refused. Later. After.');
    });

    it('says so, and goes on trying', async () => {
      const first = open();
      await first.whenSynced;
      await idle();
      const full = refuseWrites();
      // Several refusals at a time count as one
      write(first.doc, 'te');
      write(first.doc, 'xt');
      await idle();
      expect(first.state()).toBe('refused');
      expect(keeper.refused).toHaveBeenCalledWith(first, expect.anything());

      const more = vi.spyOn(indexedDB, 'open');
      vi.advanceTimersByTime(RETRY_DELAYS_MS[0]);
      await idle();
      vi.advanceTimersByTime(RETRY_DELAYS_MS[1]);
      await idle();
      vi.advanceTimersByTime(RETRY_DELAYS_MS[2]);
      await idle();
      vi.advanceTimersByTime(RETRY_DELAYS_MS[2] - 1);
      await idle();
      expect(more).toHaveBeenCalledTimes(3);
      expect(first.state()).toBe('refused');
      expect(keeper.refused).toHaveBeenCalledTimes(1);

      full.mockRestore();
      vi.advanceTimersByTime(1);
      await idle();
      expect(first.state()).toBe('stored');
      expect(await storedText()).toBe('text');
    });

    it('still shows the change to everybody else', async () => {
      const first = open();
      await first.whenSynced;
      const others = vi.fn();
      first.doc.on('update', others);
      closeDatabase(first);
      vi.spyOn(indexedDB, 'open').mockImplementation(() => {
        throw new DOMException('Storage is gone', 'UnknownError');
      });

      write(first.doc, 'one');
      write(first.doc, 'two');

      expect(others).toHaveBeenCalledTimes(2);
    });

    it('has the text when the document is opened again', async () => {
      const first = open({ isSent: () => false });
      await first.whenSynced;
      write(first.doc, 'Before. ');
      await idle();
      const full = refuseWrites();
      write(first.doc, 'Refused.');
      await first.close();

      expect(keeper.release).not.toHaveBeenCalled();
      const [name, held] = keeper.hold.mock.lastCall!;
      expect(name).toBe(NAME);
      expect(held).toMatchObject({ isWhole: true, isSent: false });

      keeper = createKeeper(held);
      const second = open();
      expect(textOf(second.doc)).toBe('Before. Refused.');
      await second.whenSynced;
      full.mockRestore();
      vi.advanceTimersByTime(RETRY_DELAYS_MS[0]);
      await idle();
      expect(keeper.release).toHaveBeenCalledWith(NAME, held);
      keeper = createKeeper();
      expect(await storedText()).toBe('Before. Refused.');
    });

    it('shows a document that has room for nothing', async () => {
      const first = open();
      await first.whenSynced;
      write(first.doc, 'text');
      await first.close();
      refuseWrites();

      const second = open();
      await second.whenSynced;
      await idle();

      expect(textOf(second.doc)).toBe('text');
      expect(second.state()).toBe('stored');
    });

    it('does not count an empty document as unsaved text', async () => {
      refuseWrites();
      const first = open();
      await first.whenSynced;
      await idle();
      expect(first.state()).toBe('refused');
      expect(first.hasUnsavedText()).toBe(false);
      await first.close();
      expect(keeper.hold).not.toHaveBeenCalled();
    });

    it('does not count text as unsaved that the server has', async () => {
      const first = open({ isSent: () => true });
      await first.whenSynced;
      await idle();
      refuseWrites();
      write(first.doc, 'text');
      await idle();
      expect(first.hasUnsavedText()).toBe(false);
    });

    it('tells whoever writes a document in one go, and forgets it', async () => {
      const writer = open({ isBrief: true });
      await writer.whenSynced;
      const full = refuseWrites();
      write(writer.doc, 'text');

      await expect(writer.flush()).rejects.toThrow();
      await writer.close();

      full.mockRestore();
      vi.advanceTimersByTime(RETRY_DELAYS_MS[2]);
      await idle();
      expect(keeper.hold).not.toHaveBeenCalled();
      expect(await readRecords(NAME)).toHaveLength(0);
    });
  });

  describe('when the system closes the database', () => {
    it('opens it again with the next change', async () => {
      const first = open();
      await first.whenSynced;
      write(first.doc, 'Before. ');
      await idle();
      closeDatabase(first);

      write(first.doc, 'After. ');
      write(first.doc, 'More.');
      await idle();

      expect(first.state()).toBe('stored');
      expect(await storedText()).toBe('Before. After. More.');
    });

    it('opens it again although nobody said that it is closed', async () => {
      const first = open();
      await first.whenSynced;
      await idle();
      (
        first as unknown as { connection: { db: IDBDatabase } }
      ).connection.db.close();

      write(first.doc, 'text');
      await idle();
      vi.advanceTimersByTime(RETRY_DELAYS_MS[0]);
      await idle();

      expect(await storedText()).toBe('text');
    });
  });

  describe('when another window deletes the database', () => {
    it('lets it go, says so, and does not bring it back', async () => {
      const first = open();
      await first.whenSynced;
      write(first.doc, 'text');
      await idle();

      await deleteDatabase(NAME);
      expect(first.state()).toBe('removed');
      write(first.doc, 'more');
      await idle();
      vi.advanceTimersByTime(RETRY_DELAYS_MS[2]);
      await idle();
      await first.close();

      const names = (await indexedDB.databases()).map(({ name }) => name);
      expect(names).not.toContain(NAME);
      expect(first.hasUnsavedText()).toBe(false);
      expect(keeper.hold).not.toHaveBeenCalled();
    });

    it('says nothing when this window does it', async () => {
      const first = open();
      await first.whenSynced;
      await idle();
      first.abandon();
      await deleteDatabase(NAME);
      write(first.doc, 'more');
      await idle();

      expect(first.state()).toBe('stored');
      const names = (await indexedDB.databases()).map(({ name }) => name);
      expect(names).not.toContain(NAME);
    });
  });

  describe('when the browser cannot open or read the database', () => {
    it('rejects with the reason, and has the text later', async () => {
      const before = open();
      await before.whenSynced;
      write(before.doc, 'text');
      await before.close();
      const reason = new DOMException('Internal error', 'UnknownError');
      const broken = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
        throw reason;
      });

      const first = open();
      const error: unknown = await first.whenSynced.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnreadableDocumentError);
      expect((error as Error).cause).toBe(reason);
      expect(first.state()).toBe('unreadable');
      expect(first.isLoaded()).toBe(false);

      write(first.doc, 'from the server ');
      // There is something now that the browser doesn't store
      expect(first.state()).toBe('refused');
      broken.mockRestore();
      vi.advanceTimersByTime(RETRY_DELAYS_MS[0]);
      await idle();
      expect(first.state()).toBe('stored');
      expect(first.isLoaded()).toBe(true);
      expect(textOf(first.doc)).toContain('text');
      expect(await storedText()).toBe(textOf(first.doc));
    });

    it('does not wait for ever', async () => {
      const request = {} as IDBOpenDBRequest;
      vi.spyOn(indexedDB, 'open').mockReturnValue(request);
      const limit = new AbortController();
      vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
      const first = open({ isBrief: true });
      const failure = expect(first.whenSynced).rejects.toThrow(
        UnreadableDocumentError
      );
      limit.abort();
      await failure;

      // Nobody uses a database that comes later
      const db = { close: vi.fn() };
      Object.assign(request, { result: db });
      request.onsuccess!(new Event('success'));
      await idle();
      expect(db.close).toHaveBeenCalled();
    });

    it('leaves a damaged database as it is', async () => {
      await storeHeldText(NAME, new Uint8Array([255, 255, 255]));

      const first = open();
      await expect(first.whenSynced).rejects.toThrow(UnreadableDocumentError);
      await first.close();

      const records = await readRecords(NAME);
      expect(records.map(record => [...record])).toEqual([[255, 255, 255]]);
    });
  });
});
