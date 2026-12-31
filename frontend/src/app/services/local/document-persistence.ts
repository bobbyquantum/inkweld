import { signal } from '@angular/core';
import { openInTime, whenComplete } from '@utils/indexed-db';
import * as Y from 'yjs';

import { openExistingDatabase } from '../core/storage-context.service';

/*
 * Every document has a database of its own. The two stores are those that the
 * y-indexeddb library made in earlier versions: one has the changes in the
 * order they were made, the other has notes by key.
 */
const UPDATES = 'updates';
const NOTES = 'custom';

/** With this many records, a document is written anew as a single one. */
export const RECORDS_BEFORE_JOINING = 500;

/**
 * Changes can be large: in a project without a server, each pen stroke stores
 * the whole canvas. So a document is also written anew once its changes have
 * more bytes than this, and several times as many as the document itself.
 */
export const BYTES_BEFORE_JOINING = 1024 * 1024;
const GROWTH_BEFORE_JOINING = 4;

/** Waits before the browser is asked again. The last one repeats. */
export const RETRY_DELAYS_MS = [1_000, 5_000, 30_000];

/** This device's copy of a document can't be opened or read. */
export class UnreadableDocumentError extends Error {
  constructor(name: string, reason: unknown) {
    super(`Could not read ${name}`, { cause: reason });
    this.name = 'UnreadableDocumentError';
  }
}

/**
 * - `stored`: the browser has the document, or gets it at this moment
 * - `unreadable`: it can't read its copy, so the document is empty
 * - `refused`: it doesn't store what is in the document
 * - `removed`: another window deleted the database, or renamed the project
 *
 * An unreadable or refused document is tried again and again.
 */
export type StoringState = 'stored' | 'unreadable' | 'refused' | 'removed';

/** A document that was closed while the browser refused to store it. */
export interface HeldText {
  text: Uint8Array;
  /** The text has all that was stored before. */
  isWhole: boolean;
  /** The server has the text. */
  isSent: boolean;
}

/** Looks after all documents, see `DocumentStorageService`. */
export interface DocumentKeeper {
  /** What an earlier opening of a document could not store. */
  heldText(name: string): HeldText | undefined;
  /** Hold a text until it is released. Returns it with what was there. */
  hold(name: string, held: HeldText): HeldText;
  release(name: string, held: HeldText): void;
  /** The browser has begun to refuse a document. */
  refused(document: DocumentPersistence, reason: unknown): void;
  closed(document: DocumentPersistence): void;
}

export interface PersistenceOptions {
  /** Whether the server has all that is in the document now. */
  isSent?: () => boolean;
  /**
   * The document is only read or written and then closed. Then nothing is
   * tried again or held: `flush` tells whether the browser has it.
   */
  isBrief?: boolean;
}

interface Connection {
  db: IDBDatabase;
  /** The records whose changes the document has, and how many bytes each has. */
  records: Map<IDBValidKey, number>;
}

/**
 * Keeps a Yjs document in this browser.
 *
 * The browser can refuse to store a change: the disk is full, or the system has
 * closed the database while the app was in the background. Yjs accepts the
 * changes of a session only without a gap, so those that are stored after a
 * missing one are lost as well. From then on the document is therefore stored
 * as a whole, as soon as the browser accepts it.
 */
export class DocumentPersistence {
  private readonly storing = signal<StoringState>('stored');
  readonly state = this.storing.asReadonly();

  private synced = Promise.resolve();
  private connection: Connection | null = null;
  private opening?: Promise<Connection>;
  private reading?: Promise<void>;
  private isRead = false;
  /** The document has something that isn't stored or about to be. */
  private isIncomplete: boolean;
  /** What is being stored at the moment. */
  private readonly writes = new Set<Promise<void>>();
  private held?: HeldText;
  private failures = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private isRemoved = false;
  private closing?: Promise<void>;
  private isClosed = false;

  /** Keep `doc` in the database `name`, and give it what is stored there. */
  static open(
    name: string,
    doc: Y.Doc,
    keeper: DocumentKeeper,
    options: PersistenceOptions = {}
  ): DocumentPersistence {
    const document = new DocumentPersistence(name, doc, keeper, options);
    document.start();
    return document;
  }

  private constructor(
    readonly name: string,
    readonly doc: Y.Doc,
    private readonly keeper: DocumentKeeper,
    readonly options: PersistenceOptions
  ) {
    this.held = keeper.heldText(name);
    if (this.held) Y.applyUpdate(doc, this.held.text, this);
    this.isIncomplete = this.hasText();
    doc.on('update', this.storeChange);
    doc.on('destroy', this.closeWithDocument);
  }

  private start(): void {
    const reading = this.read();
    if (!this.held?.isWhole) this.synced = reading;
    // Not everybody waits for it
    reading.catch(() => undefined);
    if (!this.options.isBrief) void this.catchUp();
  }

  /** Resolves once the document has what is stored, rejects if that fails. */
  get whenSynced(): Promise<void> {
    return this.synced;
  }

  /** Whether the document has all that this browser has stored of it. */
  isLoaded(): boolean {
    return this.isRead || !!this.held?.isWhole;
  }

  /** Whether what is written in the document from now on has to be stored. */
  isInUse(): boolean {
    return !this.options.isBrief && !this.closing;
  }

  /** Whether something is lost if the page is closed now. */
  hasUnsavedText(): boolean {
    return this.isIncomplete && this.hasText() && !this.options.isSent?.();
  }

  /**
   * Resolves when the browser has all of the document, and rejects when it
   * refuses to store it.
   */
  async flush(): Promise<void> {
    await Promise.allSettled(this.writes);
    const { records } = await this.connect();
    if (this.isIncomplete || records.size === 0) await this.storeWhole();
  }

  /**
   * Stop storing the document. Resolves when its database is closed. What the
   * browser refuses until then is held in memory for the next opening.
   */
  close(): Promise<void> {
    this.closing ??= this.shutDown();
    return this.closing;
  }

  /**
   * Store nothing more, because the database is being deleted, or moved to
   * another name. Whatever came after that would bring it back.
   */
  abandon(): void {
    this.isRemoved = true;
    this.isIncomplete = false;
    clearTimeout(this.timer);
    if (this.connection) this.disconnect(this.connection);
    if (this.held) this.keeper.release(this.name, this.held);
    this.storing.set('stored');
  }

  /** Read a note that is stored beside the document. */
  async get(key: string): Promise<unknown> {
    const { db } = await this.connect();
    const transaction = db.transaction(NOTES);
    const note = transaction.objectStore(NOTES).get(key);
    await whenComplete(transaction);
    return note.result as unknown;
  }

  /** Store a note beside the document. */
  async set(key: string, value: unknown): Promise<void> {
    const { db } = await this.connect();
    const transaction = db.transaction(NOTES, 'readwrite');
    transaction.objectStore(NOTES).put(value, key);
    await whenComplete(transaction);
  }

  private readonly closeWithDocument = () => void this.close();

  private async shutDown(): Promise<void> {
    this.doc.off('update', this.storeChange);
    this.doc.off('destroy', this.closeWithDocument);
    clearTimeout(this.timer);
    if (!this.options.isBrief && !this.isRemoved) await this.finish();
    this.isClosed = true;
    if (this.connection) this.disconnect(this.connection);
    this.keeper.closed(this);
  }

  /** Store what is missing, and make a single record of the changes. */
  private async finish(): Promise<void> {
    const isUnsure = this.isIncomplete || this.writes.size > 0;
    // At once: the document may be opened again before the browser has it
    if (isUnsure && this.hasText()) this.hold();
    await Promise.allSettled(this.writes);
    const records = this.connection?.records.size ?? 0;
    if (!this.isIncomplete && !this.held && records <= 1) return;
    await this.storeWhole().catch(() => undefined);
  }

  private hasText(): boolean {
    return this.doc.store.clients.size > 0;
  }

  private hold(): void {
    const isWhole = this.isLoaded();
    // The document has it
    if (this.held) this.keeper.release(this.name, this.held);
    this.held = this.keeper.hold(this.name, {
      text: Y.encodeStateAsUpdate(this.doc),
      isWhole,
      isSent: !!this.options.isSent?.(),
    });
  }

  /** Do what hasn't worked so far. */
  private async catchUp(): Promise<void> {
    try {
      if (!this.isRead) await this.read();
      // An earlier version may have left a lot
      const isOvergrown = !!this.connection && hasOvergrown(this.connection);
      if (this.isIncomplete || isOvergrown) await this.storeWhole();
    } catch {
      // The next try is planned already
    }
  }

  private read(): Promise<void> {
    this.reading ??= this.load().catch(error => {
      this.reading = undefined;
      this.noteFailure(error);
      throw new UnreadableDocumentError(this.name, error);
    });
    return this.reading;
  }

  private async load(): Promise<void> {
    const connection = this.options.isBrief
      ? await this.connectToExisting()
      : await this.connect();
    if (connection) await this.loadRecords(connection);
    this.isRead = true;
    this.noteSuccess();
  }

  private async loadRecords({ db, records }: Connection): Promise<void> {
    const transaction = db.transaction(UPDATES);
    const updates = transaction.objectStore(UPDATES);
    const keys = updates.getAllKeys();
    const changes = updates.getAll() as IDBRequest<Uint8Array[]>;
    await whenComplete(transaction);
    const applyAll = () =>
      changes.result.forEach(change => Y.applyUpdate(this.doc, change));
    Y.transact(this.doc, applyAll, this, false);
    keys.result.forEach((key, index) =>
      records.set(key, changes.result[index].byteLength)
    );
    // An empty document counts as being on this device once it has a record
    if (!records.size && !this.options.isBrief) this.isIncomplete = true;
  }

  /**
   * Must not throw: Yjs wouldn't tell the others that listen to the document
   * about the change, neither the server nor the other windows.
   */
  private readonly storeChange = (update: Uint8Array, origin: unknown) => {
    if (origin === this || this.isRemoved) return;
    if (this.connection && !this.isIncomplete) {
      void this.track(this.add(this.connection, update));
      return;
    }
    const isNoticed = this.isIncomplete || !this.isRead;
    this.isIncomplete = true;
    this.updateState();
    // Otherwise the next try is under way, or planned
    if (!isNoticed) void this.catchUp();
  };

  private async add(connection: Connection, update: Uint8Array): Promise<void> {
    try {
      const key = await this.write(connection, store => store.add(update));
      connection.records.set(key, update.byteLength);
      if (hasOvergrown(connection)) {
        // If that is refused, the single changes are still there
        this.storeWhole().catch(() => undefined);
      }
    } catch (error) {
      // Of several changes that fail together, the first is enough
      if (this.isIncomplete || this.isRemoved) return;
      this.isIncomplete = true;
      this.noteFailure(error);
    }
  }

  /** Store the document as one record, in place of its single changes. */
  private storeWhole(): Promise<void> {
    return this.track(this.join());
  }

  private async join(): Promise<void> {
    let wasIncomplete = false;
    try {
      const connection = await this.connect();
      wasIncomplete = this.isIncomplete;
      // Changes from here on are stored by themselves again, after this
      this.isIncomplete = false;
      const { held } = this;
      const { records } = connection;
      connection.records = new Map();
      const whole = Y.encodeStateAsUpdate(this.doc);
      const key = await this.write(connection, updates => {
        // Not everything: another window may have added more
        for (const known of records.keys()) updates.delete(known);
        return updates.add(whole);
      });
      connection.records.set(key, whole.byteLength);
      if (held) this.keeper.release(this.name, held);
      if (this.held === held) this.held = undefined;
      this.noteSuccess();
    } catch (error) {
      this.isIncomplete ||= wasIncomplete;
      this.noteFailure(error);
      throw error;
    }
  }

  private track(work: Promise<void>): Promise<void> {
    const write = work.finally(() => this.writes.delete(write));
    this.writes.add(write);
    return write;
  }

  /** Resolves with the key of the record that `work` adds, once it's stored. */
  private async write(
    connection: Connection,
    work: (updates: IDBObjectStore) => IDBRequest<IDBValidKey>
  ): Promise<IDBValidKey> {
    try {
      const transaction = connection.db.transaction(UPDATES, 'readwrite');
      const added = work(transaction.objectStore(UPDATES));
      await whenComplete(transaction);
      return added.result;
    } catch (error) {
      // The connection may be dead, so the next try gets a new one
      this.disconnect(connection);
      throw error;
    }
  }

  private noteSuccess(): void {
    // It can also have read the document, and still refuse to store it
    if (!this.isIncomplete) this.failures = 0;
    this.updateState();
  }

  private noteFailure(reason: unknown): void {
    const isMissing = this.isIncomplete || !this.isRead;
    if (!isMissing || !this.isLasting()) return;
    if (this.failures === 0) this.keeper.refused(this, reason);
    this.failures++;
    this.updateState();
    this.plan();
  }

  private updateState(): void {
    if (this.isRemoved) return;
    const failed = this.isRead || this.hasText() ? 'refused' : 'unreadable';
    this.storing.set(this.failures > 0 ? failed : 'stored');
  }

  /** Whether there will be another try. */
  private isLasting(): boolean {
    return !this.options.isBrief && !this.isRemoved && !this.closing;
  }

  private plan(): void {
    if (this.timer !== undefined || !this.isLasting()) return;
    const last = RETRY_DELAYS_MS.length - 1;
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        void this.catchUp();
      },
      RETRY_DELAYS_MS[Math.min(this.failures - 1, last)]
    );
  }

  private connect(): Promise<Connection> {
    if (this.connection) return Promise.resolve(this.connection);
    if (this.isRemoved || this.isClosed) {
      return Promise.reject(new Error(`${this.name} is closed`));
    }
    this.opening ??= openInTime(openDatabase(this.name))
      .then(db => this.adopt(db))
      .finally(() => (this.opening = undefined));
    return this.opening;
  }

  /**
   * Only reading a document must not make a database for it, or it would count
   * as being on this device.
   */
  private async connectToExisting(): Promise<Connection | null> {
    const db = await openInTime(openExistingDatabase(this.name));
    if (db && hasStore(db, UPDATES)) return this.adopt(db);
    db?.close();
    return null;
  }

  private adopt(db: IDBDatabase): Connection {
    const connection: Connection = { db, records: new Map() };
    // The system closed the database, or somebody cleared the browser's data
    db.onclose = () => this.disconnect(connection);
    // Another window wants to delete the database, or to change its stores
    db.onversionchange = ({ newVersion }) => {
      this.disconnect(connection);
      if (newVersion !== null) return;
      this.abandon();
      this.storing.set('removed');
    };
    this.connection = connection;
    if (this.isClosed || this.isRemoved) this.disconnect(connection);
    return connection;
  }

  private disconnect(connection: Connection): void {
    connection.db.close();
    if (this.connection === connection) this.connection = null;
  }
}

/** Store the text of a document that isn't open, beside what is there. */
export async function storeHeldText(
  name: string,
  text: Uint8Array
): Promise<void> {
  const db = await openInTime(openDatabase(name));
  try {
    const transaction = db.transaction(UPDATES, 'readwrite');
    transaction.objectStore(UPDATES).add(text);
    await whenComplete(transaction);
  } finally {
    db.close();
  }
}

/** Whether the document is worth being written anew, as a single record. */
function hasOvergrown({ records }: Connection): boolean {
  let total = 0;
  let largest = 0;
  for (const bytes of records.values()) {
    total += bytes;
    largest = Math.max(largest, bytes);
  }
  // The document itself is about as large as the largest record, or larger
  const room = Math.max(BYTES_BEFORE_JOINING, GROWTH_BEFORE_JOINING * largest);
  return records.size >= RECORDS_BEFORE_JOINING || total - largest > room;
}

function hasStore(db: IDBDatabase, store: string): boolean {
  return db.objectStoreNames.contains(store);
}

/** Open a document's database, and make it if there is none. */
async function openDatabase(name: string): Promise<IDBDatabase> {
  const db = await requestDatabase(name);
  if (hasStore(db, UPDATES) && hasStore(db, NOTES)) return db;
  // It was once opened without making them
  db.close();
  return requestDatabase(name, db.version + 1);
}

function requestDatabase(name: string, version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!hasStore(db, UPDATES)) {
        db.createObjectStore(UPDATES, { autoIncrement: true });
      }
      if (!hasStore(db, NOTES)) db.createObjectStore(NOTES);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error!);
  });
}
