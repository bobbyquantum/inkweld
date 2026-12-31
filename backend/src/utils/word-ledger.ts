import type * as Y from 'yjs';

import { logger } from '../services/logger.service';
import { countDocumentWords } from './document-words';

const log = logger.child('WordLedger');

/**
 * How long somebody writes, or rests, before what they have written so far is
 * recorded, though their chapter stays open. So the statistics show an evening
 * while it goes on, one that lasts past midnight counts for both days, a tab
 * that is never closed counts at all, and a restart of the server loses little.
 */
const STRETCH_MS = 15 * 60 * 1000;

/** What somebody has written in a document in one go, over one connection. */
export interface WritingStretch {
  /** When its first and its last change came (epoch ms). */
  startedAt: number;
  changedAt: number;
  /** Words in the whole document before the first change and after the last. */
  startWordCount: number;
  endWordCount: number;
  /**
   * Words that its changes have added, less those they have taken away. Not
   * the difference of the two counts: others may have written in between.
   */
  wordsDelta: number;
}

/** A stretch together with what came right after it. */
export function joinStretches(
  earlier: WritingStretch | undefined,
  later: WritingStretch
): WritingStretch {
  if (!earlier) return later;
  return {
    startedAt: earlier.startedAt,
    changedAt: later.changedAt,
    startWordCount: earlier.startWordCount,
    endWordCount: later.endWordCount,
    wordsDelta: earlier.wordsDelta + later.wordsDelta,
  };
}

/** Whether a stretch is to be recorded, though its writer still has the chapter open. */
export function isStretchOver(stretch: WritingStretch, now: number): boolean {
  if (now - stretch.changedAt >= STRETCH_MS) return true;
  // With fewer words than before, wait: a passage that was cut out may be put
  // back elsewhere in a moment, and would count as new after a fresh start.
  return stretch.wordsDelta > 0 && now - stretch.startedAt >= STRETCH_MS;
}

/**
 * Credits the words of a document to the connections whose changes bring them.
 * Both servers apply a client's update with its connection as the origin. What
 * an assistant, a restored version or a repair changes is nobody's.
 *
 * Words are counted when the author changes and when {@link settle} asks for it,
 * not at every key press: 20,000 words take about two milliseconds.
 */
export class WordLedger {
  /** What takes the words that come over a connection. */
  private readonly takers = new Map<unknown, (written: WritingStretch) => void>();
  /** Words at the last count. Null: count before the next change. */
  private words: number | null = null;
  /** The changes since the last count. They all have the same origin. */
  private uncounted: { origin: unknown; startedAt: number; changedAt: number } | null = null;

  constructor(private readonly doc: Y.Doc) {
    doc.on('beforeTransaction', ({ origin }: Y.Transaction) => {
      if (this.uncounted?.origin !== origin) this.settle();
      this.words ??= this.count();
    });
    doc.on('update', (_update: Uint8Array, origin: unknown) => {
      const changedAt = Date.now();
      const startedAt = this.uncounted?.startedAt ?? changedAt;
      this.uncounted = { origin, startedAt, changedAt };
    });
  }

  /**
   * Hand `take` the words that changes over this connection bring. It is called
   * inside a transaction of the document, so it must not throw.
   */
  follow(connection: unknown, take: (written: WritingStretch) => void): void {
    this.takers.set(connection, take);
  }

  /** Count what came over this connection last, and forget it. */
  leave(connection: unknown): void {
    this.settle();
    this.takers.delete(connection);
  }

  /** Count now, for whoever has made the last changes. */
  settle(): void {
    if (!this.uncounted) return;
    const { origin, startedAt, changedAt } = this.uncounted;
    const startWordCount = this.words;
    const endWordCount = this.count();
    this.uncounted = null;
    this.words = endWordCount;
    if (startWordCount === null || endWordCount === null) return;
    const wordsDelta = endWordCount - startWordCount;
    this.takers.get(origin)?.({ startedAt, changedAt, startWordCount, endWordCount, wordsDelta });
  }

  /**
   * Words in the document, or null when it can't be read. Must not throw: Yjs
   * calls this inside a transaction, which would then never end.
   */
  private count(): number | null {
    try {
      return countDocumentWords(this.doc);
    } catch (error) {
      log.warn('Could not count the words of a document', { error: String(error) });
      return null;
    }
  }
}
