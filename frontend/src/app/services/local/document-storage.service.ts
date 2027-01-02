import {
  computed,
  DestroyRef,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forEachSequential } from '@inkweld/async';
import { openInTime } from '@utils/indexed-db';
import * as Y from 'yjs';

import { LoggerService } from '../core/logger.service';
import {
  type DatabaseRemoval,
  openExistingDatabase,
  StorageContextService,
} from '../core/storage-context.service';
import {
  type DocumentKeeper,
  DocumentPersistence,
  type HeldText,
  type PersistenceOptions,
  storeHeldText,
  type StoringState,
} from './document-persistence';

/** Time between two tries to store the texts of closed documents. */
export const HELD_RETRY_MS = 30_000;

/**
 * Opens the databases in which this browser keeps documents, one for each, and
 * looks after what the browser refuses to store.
 */
@Injectable({ providedIn: 'root' })
export class DocumentStorageService implements DocumentKeeper {
  private readonly logger = inject(LoggerService);
  private readonly storageContext = inject(StorageContextService);

  private readonly opened = signal<readonly DocumentPersistence[]>([]);
  /** Texts of closed documents, by the name of their database. */
  private readonly held = signal<ReadonlyMap<string, HeldText>>(new Map());
  private heldTimer?: ReturnType<typeof setInterval>;

  /**
   * Whether something isn't stored at this moment, though it should be. That
   * is mostly over with the next try, so wait a little before saying so.
   */
  readonly isRefusing = computed(
    () =>
      this.held().size > 0 ||
      this.opened().some(document => document.state() === 'refused')
  );

  /**
   * Whether it would be wrong to say that this browser saves what is written:
   * it refuses to, or another window has removed an open document.
   */
  readonly isNotSaving = computed(
    () =>
      this.isRefusing() ||
      this.opened().some(document => document.state() === 'removed')
  );

  /** Whether the text of a closed document is only here, in memory. */
  readonly holdsUnsentText = computed(() =>
    [...this.held().values()].some(held => !held.isSent)
  );

  constructor() {
    this.storageContext.databaseRemoval$
      .pipe(takeUntilDestroyed())
      .subscribe(removal => this.followRemoval(removal));
    globalThis.addEventListener('beforeunload', this.askBeforeLeaving);
    inject(DestroyRef).onDestroy(() => {
      globalThis.removeEventListener('beforeunload', this.askBeforeLeaving);
      clearInterval(this.heldTimer);
    });
  }

  /**
   * Keep a document in the database `name` until it is closed. Wait for
   * `whenSynced` before the document is shown or changed.
   */
  open(
    name: string,
    doc: Y.Doc,
    options: Pick<PersistenceOptions, 'isSent'> = {}
  ): DocumentPersistence {
    const document = DocumentPersistence.open(name, doc, this, options);
    this.opened.update(others => [...others, document]);
    return document;
  }

  /**
   * Open a document only to read it or to write into it. It is closed when the
   * document is destroyed. Rejects when the browser can't read it. What is
   * written is safe once `flush` has resolved.
   */
  async openBriefly(name: string, doc: Y.Doc): Promise<DocumentPersistence> {
    const document = DocumentPersistence.open(name, doc, this, {
      isBrief: true,
    });
    try {
      await document.whenSynced;
      return document;
    } catch (error) {
      await document.close();
      throw error;
    }
  }

  /** Open a document briefly for `work`, and destroy it after that. */
  async use<T>(
    name: string,
    doc: Y.Doc,
    work: (stored: DocumentPersistence) => T | Promise<T>
  ): Promise<T> {
    try {
      return await work(await this.openBriefly(name, doc));
    } finally {
      doc.destroy();
    }
  }

  /**
   * Whether this browser has a document, or gets it as soon as it accepts it.
   * Never creates its database. One without stores has none. Rejects when it
   * can't be opened.
   */
  async isStored(name: string): Promise<boolean> {
    if (this.held().has(name)) return true;
    const db = await openInTime(openExistingDatabase(name));
    const isStored = !!db?.objectStoreNames.length;
    db?.close();
    return isStored;
  }

  /**
   * Whether an open document is empty because the browser can't read its copy.
   */
  isUnreadable(name: string): boolean {
    return this.isIn(name, 'unreadable');
  }

  /**
   * Whether another window deleted the database of an open document, or renamed
   * its project. What is written here from then on is not kept.
   */
  isRemoved(name: string): boolean {
    return this.isIn(name, 'removed');
  }

  private isIn(name: string, state: StoringState): boolean {
    return this.opened().some(
      document => document.name === name && document.state() === state
    );
  }

  heldText(name: string): HeldText | undefined {
    return this.held().get(name);
  }

  hold(name: string, text: HeldText): HeldText {
    const other = this.held().get(name);
    // Neither has to have all of the other
    const held = other
      ? {
          text: Y.mergeUpdates([other.text, text.text]),
          isWhole: other.isWhole || text.isWhole,
          isSent: other.isSent && text.isSent,
        }
      : text;
    this.held.update(all => new Map(all).set(name, held));
    this.heldTimer ??= setInterval(
      () => void this.storeAllHeld(),
      HELD_RETRY_MS
    );
    return held;
  }

  release(name: string, held: HeldText): void {
    if (this.held().get(name) === held) this.forget(name);
  }

  refused(document: DocumentPersistence, reason: unknown): void {
    this.logger.warn(
      'DocumentStorage',
      `The browser refuses to store ${document.name}`,
      reason
    );
  }

  closed(document: DocumentPersistence): void {
    this.opened.update(all => all.filter(other => other !== document));
  }

  private forget(name: string): void {
    if (!this.held().has(name)) return;
    const others = new Map(this.held());
    others.delete(name);
    this.held.set(others);
    if (others.size > 0) return;
    clearInterval(this.heldTimer);
    this.heldTimer = undefined;
  }

  /** This window deletes databases, or moves them to other names. */
  private followRemoval(removal: DatabaseRemoval): void {
    if ('name' in removal) {
      this.abandon(name => name === removal.name);
    } else if (removal.newPrefix === undefined) {
      this.abandon(name => name.startsWith(removal.prefix));
    } else {
      this.carryOver(removal.prefix, removal.newPrefix);
    }
  }

  /**
   * Store what is open or held under `prefix` in databases with other names
   * from now on, since their project has another address. Another window may
   * have moved the databases themselves already.
   */
  carryOver(prefix: string, newPrefix: string): void {
    const { inUse, held } = this.abandon(name => name.startsWith(prefix));
    const newName = (name: string) => newPrefix + name.slice(prefix.length);
    // Before the documents are opened, which take what is held for them
    for (const [name, text] of held) this.hold(newName(name), text);
    for (const { name, doc, options } of inUse) {
      this.open(newName(name), doc, { isSent: options.isSent });
    }
  }

  /**
   * Store nothing any more in the databases that are meant. Returns what was
   * open and held.
   */
  private abandon(isMeant: (name: string) => boolean) {
    const open = this.opened().filter(document => isMeant(document.name));
    const inUse = open.filter(document => document.isInUse());
    const held = [...this.held()].filter(([name]) => isMeant(name));
    for (const document of open) document.abandon();
    for (const [name] of held) this.forget(name);
    return { inUse, held };
  }

  /**
   * Resolves once the browser has all that is in the documents that are open
   * or just being closed. Also when it refuses something, which it's asked
   * again and again then.
   */
  async storeAll(): Promise<void> {
    await Promise.allSettled(
      this.opened().map(document =>
        document.isInUse() ? document.flush() : document.close()
      )
    );
  }

  /**
   * Store what is held of a closed document, before its database is copied.
   * Rejects when the browser refuses it.
   */
  async storeHeld(name: string): Promise<void> {
    const held = this.held().get(name);
    if (!held) return;
    await storeHeldText(name, held.text);
    this.release(name, held);
  }

  private async storeAllHeld(): Promise<void> {
    // Sequential: a browser that has just recovered shouldn't get all at once.
    // What it refuses is tried again the next time.
    await forEachSequential([...this.held().keys()], name =>
      this.storeHeld(name).catch(() => undefined)
    );
  }

  private readonly askBeforeLeaving = (event: Event): void => {
    const isUnsaved =
      this.holdsUnsentText() ||
      this.opened().some(document => document.hasUnsavedText());
    if (isUnsaved) event.preventDefault();
  };
}
