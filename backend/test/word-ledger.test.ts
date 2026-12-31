import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';
import * as Y from 'yjs';
import {
  isStretchOver,
  joinStretches,
  WordLedger,
  type WritingStretch,
} from '../src/utils/word-ledger';

const EVENING = Date.UTC(2026, 11, 24, 20);
const QUARTER_MS = 15 * 60 * 1000;

describe('WordLedger', () => {
  let doc: Y.Doc;
  let ledger: WordLedger;
  /** What was handed over for each connection. */
  let taken: Record<string, WritingStretch[]>;

  beforeEach(() => {
    setSystemTime(EVENING);
    doc = new Y.Doc();
    ledger = new WordLedger(doc);
    taken = {};
  });

  afterEach(() => setSystemTime());

  function follow(writer: string): void {
    taken[writer] = [];
    ledger.follow(writer, (written) => taken[writer].push(written));
  }

  /** Add a paragraph, as a change that came from `origin`. */
  function write(origin: unknown, words: string): void {
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.push([new Y.XmlText(words)]);
    doc.transact(() => doc.getXmlFragment('prosemirror').push([paragraph]), origin);
  }

  function removeFirstParagraph(origin: unknown): void {
    doc.transact(() => doc.getXmlFragment('prosemirror').delete(0, 1), origin);
  }

  const wordsOf = (writer: string) => taken[writer].map(({ wordsDelta }) => wordsDelta);

  it('credits the words of a change to the connection it came over', () => {
    write('storage', 'It was a dark night.');
    follow('mara');
    write('mara', 'The lamp was out.');
    setSystemTime(EVENING + 60_000);
    write('mara', 'Nobody saw.');
    ledger.settle();

    expect(taken.mara).toEqual([
      {
        startedAt: EVENING,
        changedAt: EVENING + 60_000,
        startWordCount: 5,
        endWordCount: 11,
        wordsDelta: 6,
      },
    ]);
  });

  it('gives nothing to somebody who only reads along', () => {
    follow('mara');
    follow('tomas');
    write('mara', 'The lamp was out.');
    ledger.leave('tomas');
    ledger.leave('mara');

    expect(wordsOf('mara')).toEqual([4]);
    expect(wordsOf('tomas')).toEqual([]);
  });

  it('keeps two people apart who write at the same time', () => {
    follow('mara');
    follow('tomas');
    write('tomas', 'An old sentence that has to go.');
    ledger.settle();

    write('mara', 'One two three.');
    removeFirstParagraph('tomas');
    write('mara', 'Four five.');
    ledger.settle();

    expect(wordsOf('mara')).toEqual([3, 2]);
    expect(wordsOf('tomas')).toEqual([7, -7]);
  });

  it('gives nobody what an assistant or a restored version brings', () => {
    follow('mara');
    write('mara', 'Hers.');
    write(null, 'Three hundred words of an assistant.');
    write('mara', 'Hers again.');
    write(undefined, 'And more.');
    ledger.settle();

    expect(wordsOf('mara')).toEqual([1, 2]);
    expect(taken.mara[1]).toMatchObject({ startWordCount: 7, endWordCount: 9 });
  });

  it('counts what came last when the connection ends, and nothing after that', () => {
    follow('mara');
    write('mara', 'The lamp was out.');
    ledger.leave('mara');
    write('mara', 'Too late.');
    ledger.settle();
    ledger.leave('mara');

    expect(wordsOf('mara')).toEqual([4]);
  });

  it('hands over nothing twice, and nothing when nothing has changed', () => {
    follow('mara');
    doc.transact(() => undefined, 'mara');
    ledger.settle();
    write('mara', 'The lamp was out.');
    ledger.settle();
    ledger.settle();
    ledger.leave('mara');

    expect(wordsOf('mara')).toEqual([4]);
  });

  it('hands over a change without new words too, so that its time is known', () => {
    follow('mara');
    write('mara', 'The lamp was out.');
    ledger.settle();
    const text = doc.getXmlFragment('prosemirror').get(0) as Y.XmlElement;
    setSystemTime(EVENING + 5_000);
    doc.transact(() => (text.get(0) as Y.XmlText).format(0, 3, { strong: {} }), 'mara');
    ledger.settle();

    expect(taken.mara[1]).toMatchObject({ changedAt: EVENING + 5_000, wordsDelta: 0 });
  });

  it('counts once for many changes', () => {
    follow('mara');
    let reads = 0;
    const getXmlFragment = doc.getXmlFragment.bind(doc);
    for (let i = 0; i < 50; i++) write('mara', 'More words.');
    doc.getXmlFragment = (name?: string) => {
      reads++;
      return getXmlFragment(name);
    };
    ledger.settle();
    expect(reads).toBe(1);
    ledger.settle();
    ledger.leave('mara');
    expect(reads).toBe(1);
  });

  it('credits nobody while the document can’t be read, and never breaks a change', () => {
    follow('mara');
    follow('tomas');
    write('mara', 'The lamp was out.');
    const share = doc.share;
    Object.defineProperty(doc, 'share', {
      configurable: true,
      get: () => {
        throw new Error('This document can’t be read');
      },
    });
    ledger.settle();
    Object.defineProperty(doc, 'share', { configurable: true, value: share });
    expect(taken).toEqual({ mara: [], tomas: [] });

    write('tomas', 'Two words.');
    ledger.settle();
    expect(taken.tomas).toEqual([
      expect.objectContaining({ startWordCount: 4, endWordCount: 6, wordsDelta: 2 }),
    ]);
  });
});

describe('joinStretches', () => {
  const first: WritingStretch = {
    startedAt: 1_000,
    changedAt: 5_000,
    startWordCount: 100,
    endWordCount: 110,
    wordsDelta: 10,
  };

  it('begins with the first one', () => {
    expect(joinStretches(undefined, first)).toEqual(first);
  });

  it('adds up what one person has written, not what the document has gained', () => {
    const second = {
      startedAt: 6_000,
      changedAt: 9_000,
      startWordCount: 250,
      endWordCount: 247,
      wordsDelta: -3,
    };
    expect(joinStretches(first, second)).toEqual({
      startedAt: 1_000,
      changedAt: 9_000,
      startWordCount: 100,
      endWordCount: 247,
      wordsDelta: 7,
    });
  });
});

describe('isStretchOver', () => {
  const stretch = (wordsDelta: number): WritingStretch => ({
    startedAt: 0,
    changedAt: QUARTER_MS - 1_000,
    startWordCount: 100,
    endWordCount: 100 + wordsDelta,
    wordsDelta,
  });

  it.each([
    ['somebody who writes', 25, QUARTER_MS - 1, false],
    ['somebody who has written for a quarter of an hour', 25, QUARTER_MS, true],
    // They may be about to put a passage back that they have cut out
    ['somebody who has fewer words than before', -25, QUARTER_MS, false],
    ['somebody who only changes the format', 0, QUARTER_MS, false],
    ['somebody who rests after that', -25, 2 * QUARTER_MS - 1_000, true],
    ['somebody who hasn’t rested as long', -25, 2 * QUARTER_MS - 1_001, false],
  ])('tells for %s', (_who, wordsDelta, now, isOver) => {
    expect(isStretchOver(stretch(wordsDelta), now)).toBe(isOver);
  });
});
