import { TestBed } from '@angular/core/testing';
import * as Y from 'yjs';

import {
  deleteDatabase,
  fakeClock,
  readRecords,
  refuseWrites,
} from '../../../testing/document-database';
import { LoggerService } from '../core/logger.service';
import { StorageContextService } from '../core/storage-context.service';
import {
  type DocumentPersistence,
  RETRY_DELAYS_MS,
  UnreadableDocumentError,
} from './document-persistence';
import {
  DocumentStorageService,
  HELD_RETRY_MS,
} from './document-storage.service';

/** Let the database do what it was asked, without the time going on. */
async function idle(): Promise<void> {
  for (let i = 0; i < 40; i++) {
    await new Promise(resolve => setImmediate(resolve));
  }
}

const textOf = (doc: Y.Doc) => doc.getText('text').toJSON();
const write = (doc: Y.Doc, text: string) =>
  doc.getText('text').insert(doc.getText('text').length, text);

describe('DocumentStorageService', () => {
  const NOVEL = 'local:alice:novel:';
  const CHAPTER = `${NOVEL}chapter-1`;
  let service: DocumentStorageService;
  let storageContext: StorageContextService;
  let logger: { warn: ReturnType<typeof vi.fn> };
  let full: { mockRestore(): void } | undefined;

  async function open(name = CHAPTER, isSent = false) {
    const document = service.open(name, new Y.Doc(), { isSent: () => isSent });
    await document.whenSynced;
    await idle();
    return document;
  }

  async function storedText(name = CHAPTER): Promise<string> {
    const doc = new Y.Doc();
    const stored = await service.openBriefly(name, doc);
    await stored.close();
    return textOf(doc);
  }

  /** Write into a document and close it while the browser refuses it. */
  async function closeRefused(text: string, isSent = false): Promise<void> {
    const document = await open(CHAPTER, isSent);
    full = refuseWrites();
    write(document.doc, text);
    await document.close();
  }

  function isAskedBeforeLeaving(): boolean {
    const event = new Event('beforeunload', { cancelable: true });
    globalThis.dispatchEvent(event);
    return event.defaultPrevented;
  }

  beforeEach(async () => {
    fakeClock();
    logger = { warn: vi.fn() };
    TestBed.configureTestingModule({
      providers: [{ provide: LoggerService, useValue: logger }],
    });
    await Promise.all(
      [CHAPTER, 'local:alice:renamed:chapter-1'].map(deleteDatabase)
    );
    storageContext = TestBed.inject(StorageContextService);
    service = TestBed.inject(DocumentStorageService);
  });

  afterEach(() => {
    full?.mockRestore();
    full = undefined;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('keeps a document until it is closed', async () => {
    const document = await open();
    write(document.doc, 'text');
    await document.close();

    expect(await storedText()).toBe('text');
    expect(service.isRefusing()).toBe(false);
    expect(isAskedBeforeLeaving()).toBe(false);
  });

  it('says that the browser refuses to store something, and why', async () => {
    const document = await open();
    full = refuseWrites();
    write(document.doc, 'text');
    await idle();

    expect(service.isRefusing()).toBe(true);
    expect(isAskedBeforeLeaving()).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith(
      'DocumentStorage',
      expect.stringContaining(CHAPTER),
      expect.anything()
    );

    full.mockRestore();
    vi.advanceTimersByTime(RETRY_DELAYS_MS[0]);
    await idle();
    expect(service.isRefusing()).toBe(false);
    expect(isAskedBeforeLeaving()).toBe(false);
  });

  it('stores the text of a closed document as soon as it can', async () => {
    await closeRefused('text');
    expect(service.isRefusing()).toBe(true);
    expect(service.holdsUnsentText()).toBe(true);
    expect(isAskedBeforeLeaving()).toBe(true);

    vi.advanceTimersByTime(HELD_RETRY_MS);
    await idle();
    expect(service.isRefusing()).toBe(true);

    full!.mockRestore();
    vi.advanceTimersByTime(HELD_RETRY_MS);
    await idle();
    expect(service.isRefusing()).toBe(false);
    expect(isAskedBeforeLeaving()).toBe(false);
    expect(await storedText()).toBe('text');

    const records = (await readRecords(CHAPTER)).length;
    vi.advanceTimersByTime(HELD_RETRY_MS);
    await idle();
    expect(await readRecords(CHAPTER)).toHaveLength(records);
  });

  it('gives the text of a closed document to whoever opens it', async () => {
    await closeRefused('text');

    expect(await storedText()).toBe('text');
    const again = service.open(CHAPTER, new Y.Doc());
    expect(textOf(again.doc)).toBe('text');
  });

  it('lets the page go when the server has the text', async () => {
    await closeRefused('text', true);

    expect(service.isRefusing()).toBe(true);
    expect(service.holdsUnsentText()).toBe(false);
    expect(isAskedBeforeLeaving()).toBe(false);
  });

  it('holds what either of two openings had', async () => {
    const [first, second] = [await open(), await open()];
    full = refuseWrites();
    write(first.doc, 'first ');
    write(second.doc, 'second ');
    await first.close();
    await second.close();

    const held = await storedText();
    expect(held).toContain('first ');
    expect(held).toContain('second ');
  });

  it('does not hold the text of a project that is being deleted', async () => {
    await closeRefused('text');

    await storageContext.deleteProjectDatabases('local', 'alice', 'novel');

    expect(service.isRefusing()).toBe(false);
    full!.mockRestore();
    vi.advanceTimersByTime(HELD_RETRY_MS);
    await idle();
    const names = (await indexedDB.databases()).map(({ name }) => name);
    expect(names).not.toContain(CHAPTER);
  });

  it('holds the text for the new name of a renamed project', async () => {
    await closeRefused('text');

    storageContext.databaseRemoval$.next({
      prefix: NOVEL,
      newPrefix: 'local:alice:renamed:',
    });

    expect(await storedText()).toBe('');
    expect(await storedText('local:alice:renamed:chapter-1')).toBe('text');
  });

  it('stores the text of a closed document before that is copied', async () => {
    await closeRefused('text');
    await expect(service.storeHeld(CHAPTER)).rejects.toThrow();
    expect(service.isRefusing()).toBe(true);

    full!.mockRestore();
    await service.storeHeld(CHAPTER);
    expect(service.isRefusing()).toBe(false);
    expect(await storedText()).toBe('text');

    // Nothing is held any more
    await service.storeHeld(CHAPTER);
    expect(await readRecords(CHAPTER)).toHaveLength(2);
  });

  it('knows which documents are here, also those not stored yet', async () => {
    expect(await service.isStored(CHAPTER)).toBe(false);
    // Asking makes no database
    expect(await service.isStored(CHAPTER)).toBe(false);

    await closeRefused('text');
    await storageContext.clearPrefixedData('local:bob:');
    await deleteDatabase(CHAPTER);
    expect(await service.isStored(CHAPTER)).toBe(true);

    full!.mockRestore();
    await service.storeHeld(CHAPTER);
    expect(await service.isStored(CHAPTER)).toBe(true);
  });

  it('knows which open documents the browser cannot read', async () => {
    vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
      throw new DOMException('Internal error', 'UnknownError');
    });
    const document = service.open(CHAPTER, new Y.Doc());
    await expect(document.whenSynced).rejects.toThrow(UnreadableDocumentError);

    expect(service.isUnreadable(CHAPTER)).toBe(true);
    expect(service.isUnreadable(`${NOVEL}chapter-2`)).toBe(false);
    // There is nothing yet that could be stored
    expect(service.isRefusing()).toBe(false);

    vi.advanceTimersByTime(RETRY_DELAYS_MS[0]);
    await idle();
    expect(service.isUnreadable(CHAPTER)).toBe(false);
  });

  it('counts the text of the server that joins an unreadable one', async () => {
    vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
      throw new DOMException('Internal error', 'UnknownError');
    });
    const document = service.open(CHAPTER, new Y.Doc());
    await expect(document.whenSynced).rejects.toThrow(UnreadableDocumentError);
    write(document.doc, 'from the server');

    expect(service.isUnreadable(CHAPTER)).toBe(false);
    expect(service.isRefusing()).toBe(true);
  });

  it('knows which open documents another window has deleted', async () => {
    const document = await open();
    expect(service.isRemoved(CHAPTER)).toBe(false);

    await deleteDatabase(CHAPTER);
    expect(service.isRemoved(CHAPTER)).toBe(true);
    expect(service.isRefusing()).toBe(false);
    expect(service.isNotSaving()).toBe(true);

    await document.close();
    expect(service.isRemoved(CHAPTER)).toBe(false);
    expect(service.isNotSaving()).toBe(false);
  });

  it('does not count what this window deletes itself', async () => {
    const document = await open();
    await storageContext.deleteProjectDatabases('local', 'alice', 'novel');
    write(document.doc, 'more');
    await idle();

    expect(service.isRemoved(CHAPTER)).toBe(false);
    const names = (await indexedDB.databases()).map(({ name }) => name);
    expect(names).not.toContain(CHAPTER);
  });

  it('tells whoever reads a document when that is not possible', async () => {
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new DOMException('Internal error', 'UnknownError');
    });
    const doc = new Y.Doc();

    const opening: Promise<DocumentPersistence> = service.openBriefly(
      CHAPTER,
      doc
    );

    await expect(opening).rejects.toThrow(UnreadableDocumentError);
    expect(service.isRefusing()).toBe(false);
  });
});
