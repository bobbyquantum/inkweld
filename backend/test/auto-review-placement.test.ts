/**
 * Where a review puts its suggestions: on the words that the model means, also
 * when it miscounts letters or quotes the same words twice, and when people go
 * on writing while it reads. Real Yjs documents, with stand-ins for the model
 * and the store.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import * as Y from 'yjs';
import { findQuote } from '../src/services/auto-review-placement';
import { autoReviewRejectionService } from '../src/services/auto-review-rejection.service';
import { autoReviewService } from '../src/services/auto-review.service';
import { openAILintService } from '../src/services/openai-lint.service';
import { projectService } from '../src/services/project.service';
import { yjsService } from '../src/services/yjs.service';
import type { DatabaseInstance } from '../src/types/context';

const DOCUMENT_ID = 'alice:novel:doc-1/';

type Inline = string | Y.XmlElement;

function element(name: string, attributes: Record<string, string>, ...content: Inline[]) {
  const node = new Y.XmlElement(name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.insert(
    0,
    content.map((child) => (typeof child === 'string' ? new Y.XmlText(child) : child))
  );
  return node;
}

const paragraph = (...content: Inline[]) => element('paragraph', {}, ...content);
const lineBreak = () => element('hard_break', {});
const mention = (displayText: string) => element('elementRef', { displayText });

function documentWith(...blocks: Y.XmlElement[]): Y.Doc {
  const doc = new Y.Doc();
  doc.getXmlFragment('prosemirror').insert(0, blocks);
  return doc;
}

/** A correction as a model writes it: the quote, what to put there, and about where. */
const correction = (original: string, corrected?: string, at = 0, paragraphIndex = 0) => ({
  paragraph_index: paragraphIndex,
  start_pos: at,
  original_text: original,
  corrected_text: corrected,
  error_type: 'grammar',
  recommendation: 'Because.',
});

/** The document's texts in order, with [brackets] around marked words. */
function shown(node: Y.XmlFragment | Y.XmlElement): string[] {
  return node.toArray().flatMap((child) => {
    if (child instanceof Y.XmlElement) return shown(child);
    const ops = (child as Y.XmlText).toDelta() as { insert: string; attributes?: object }[];
    return [ops.map((op) => (op.attributes ? `[${op.insert}]` : op.insert)).join('')];
  });
}

function text(doc: Y.Doc, block = 0): Y.XmlText {
  const node = doc.getXmlFragment('prosemirror').get(block) as Y.XmlElement;
  return node.get(0) as Y.XmlText;
}

describe('findQuote', () => {
  // "|" stands where the quote is meant, and the model is `off` letters wrong
  it.each([
    ['at the very place', 'He |dont know and she dont care.', 'dont', 0],
    ['some letters off', 'Was there a light down there? They left |there coats.', 'there', -6],
    ['too far behind', 'Was |there a light down there? They left there coats.', 'there', 9],
    ['not inside a word', 'Marta had |a cat and an apple.', 'a', -8],
    ['not in "it\'s"', "It's late, it's dark, but |it is fine.", 'it', -12],
    ['behind an elision', "Un homme et l'|homme.", 'homme', 0],
    ['inside a word when it only stands there', '他去了|学校。', '学校', 3],
    ['with a comma', 'She |late, he late.', 'late,', 7],
  ])('finds a quote %s', (_what, marked, quote, off) => {
    const [before, after] = marked.split('|');
    const at = before.length;

    expect(findQuote(before + after, quote, at + off)).toBe(at);
  });

  it.each([
    ['is not there', 'Hello world.', 'word', 0],
    ['is empty', 'Hello world.', '', 0],
    ['is as near on the left as on the right', 'dont and dont', 'dont', 4.5],
    ['stands there twice and has no position', 'dont and dont', 'dont', NaN],
  ])('gives up on a quote that %s', (_what, words, quote, near) => {
    expect(findQuote(words, quote, near)).toBeNull();
  });

  it('needs no position for words that occur once', () => {
    expect(findQuote('He dont know.', 'dont', NaN)).toBe(3);
  });
});

describe('placing suggestions', () => {
  let store: Y.Doc;
  let spies: ReturnType<typeof spyOn>[];
  let processDocument: ReturnType<typeof spyOn>;

  /** Review `store` with a model that answers `corrections`, and does `meanwhile` while it reads. */
  async function review(
    corrections: ReturnType<typeof correction>[],
    meanwhile: () => void = () => undefined
  ) {
    processDocument.mockImplementation((() => {
      meanwhile();
      return Promise.resolve({ corrections, source: 'openai' });
    }) as never);
    const { suggestions } = await autoReviewService.reviewDocument(
      {} as DatabaseInstance,
      DOCUMENT_ID,
      'general',
      'medium'
    );
    return suggestions;
  }

  const received = () => processDocument.mock.lastCall?.[1] as string[];
  const fragment = () => store.getXmlFragment('prosemirror');

  beforeEach(() => {
    processDocument = spyOn(openAILintService, 'processDocument');
    spies = [
      processDocument,
      spyOn(openAILintService, 'isAiEnabled').mockResolvedValue(true),
      spyOn(projectService, 'findByUsernameAndSlug').mockResolvedValue({ id: 'p' } as never),
      spyOn(autoReviewRejectionService, 'getRejections').mockResolvedValue([]),
      spyOn(yjsService, 'getDocument').mockImplementation((() =>
        Promise.resolve({ doc: store })) as never),
    ];
  });

  afterEach(() => {
    for (const spy of spies) spy.mockRestore();
  });

  it('marks what the model means, and Accept changes that place', async () => {
    store = documentWith(paragraph('Was there a light on down there? They left there coats.'));

    const [{ id, suggestion }] = await review([correction('there', 'their', 38)]);

    expect(shown(fragment())).toEqual([
      'Was there a light on down there? They left [there] coats.',
    ]);
    expect(await autoReviewService.acceptSuggestion(DOCUMENT_ID, id, suggestion)).toBe('accepted');
    expect(shown(fragment())).toEqual(['Was there a light on down there? They left their coats.']);
  });

  it.each([
    ['first', [0, 1, 2]],
    ['last', [1, 2, 0]],
  ])('keeps the corrections in a sentence when its new version comes %s', async (_when, order) => {
    store = documentWith(paragraph('He dont know where they goes. Good.'));
    const answer = [
      correction('He dont know where they goes.', "He didn't know where they went."),
      correction('dont', "doesn't", 3),
      correction('they goes', 'they go', 19),
    ];

    const suggestions = await review(order.map((i) => answer[i]));

    expect(suggestions).toHaveLength(2);
    expect(shown(fragment())).toEqual(['He [dont] know where [they goes]. Good.']);
  });

  it.each([
    ['15', ['He dont know, I [dont] care.']],
    [null, ['He dont know, I dont care.']],
    ['', ['He dont know, I dont care.']],
    [undefined, ['He dont know, I dont care.']],
  ])('goes by the position %j that a model writes', async (position, expected) => {
    store = documentWith(paragraph('He dont know, I dont care.'));

    await review([{ ...correction('dont', "don't"), start_pos: position as unknown as number }]);

    expect(shown(fragment())).toEqual(expected);
  });

  it('marks words once that the model corrects twice', async () => {
    store = documentWith(paragraph('He dont know.'), paragraph('He dont care.'));

    const suggestions = await review([
      correction('dont', "doesn't", 3),
      correction('dont', "didn't", 3),
      correction('dont', "doesn't", 3, 1),
    ]);

    expect(suggestions.map((s) => s.suggestion)).toEqual(["doesn't", "doesn't"]);
    expect(shown(fragment())).toEqual(['He [dont] know.', 'He [dont] care.']);
  });

  it('counts an emoji in the name of a mention like everything else', async () => {
    store = documentWith(paragraph('Then ', mention('Luna 🌙'), ' and her friends was late.'));

    await review([correction('was', 'were', 29)]);

    expect(shown(fragment())).toEqual(['Then ', ' and her friends [was] late.']);
  });

  it('shows the model line breaks and pictures as ends of lines', async () => {
    store = documentWith(
      paragraph('Dear Marta,', lineBreak(), 'the road were long', lineBreak(), 'and cold.'),
      paragraph('Look: ', element('image', { src: 'a.png' }), 'my house.')
    );

    const suggestions = await review([
      correction('were', 'was', 9),
      correction('long\nand', 'long, and', 26),
    ]);

    expect(received()).toEqual(['Dear Marta,\nthe road were long\nand cold.', 'Look: \nmy house.']);
    expect(suggestions).toHaveLength(1);
    expect(shown(fragment()).slice(0, 3)).toEqual([
      'Dear Marta,',
      'the road [were] long',
      'and cold.',
    ]);
  });

  it('leaves preformatted text alone, which can carry no marks', async () => {
    store = documentWith(paragraph('He dont know.'), element('code_block', {}, 'He dont know.'));

    await review([correction('dont', "doesn't", 3), correction('dont', "doesn't", 3, 1)]);

    expect(received()).toEqual(['He dont know.']);
    expect(shown(fragment())).toEqual(['He [dont] know.', 'He dont know.']);
  });

  it('reads the lines of a conversation, a list and a table block by block', async () => {
    store = documentWith(
      element(
        'speech',
        {},
        element('parenthetical', {}, 'whisper'),
        element('dialogue', {}, 'Where is ', mention('Luna'), '?')
      ),
      element('bullet_list', {}, element('list_item', {}, paragraph('one'), paragraph('two'))),
      element('table', {}, element('table_row', {}, element('table_cell', {}, paragraph('three'))))
    );

    await review([]);

    expect(received()).toEqual(['whisper', 'Where is Luna?', 'one', 'two', 'three']);
  });

  it.each([[undefined], [''], ['He sat down.']])(
    'takes a correction that puts %j there for a remark',
    async (corrected) => {
      store = documentWith(paragraph('He sat down.'));

      const suggestions = await review([correction('He sat down.', corrected)]);

      expect(suggestions.map(({ suggestion, message }) => [suggestion, message])).toEqual([
        ['', 'Because.'],
      ]);
      expect(shown(fragment())).toEqual(['[He sat down.]']);
    }
  );

  it('gets over an answer with parts missing', async () => {
    store = documentWith(paragraph('He dont know.'));

    const suggestions = await review([
      {} as never,
      { paragraph_index: 7, original_text: 'dont' } as never,
      { paragraph_index: 0, original_text: 'dont' } as never,
    ]);

    expect(suggestions).toMatchObject([
      { originalText: 'dont', suggestion: '', message: '', category: '', severity: 'suggestion' },
    ]);
  });

  describe('while people go on writing', () => {
    const dark = [correction('drak', 'dark', 9)];

    beforeEach(() => {
      store = documentWith(paragraph('It was a drak and stormy night.'), paragraph('The end.'));
    });

    it.each([
      ['in front of it', (t: Y.XmlText) => t.insert(0, 'One. '), 'One. It was a [drak] and'],
      ['nothing but its spaces', (t: Y.XmlText) => t.delete(0, 7), 'a [drak] and'],
      ['right behind it', (t: Y.XmlText) => t.insert(13, ', cold'), 'It was a [drak], cold and'],
      ['a new format for it', (t: Y.XmlText) => t.format(9, 4, { em: {} }), 'It was a [drak] and'],
    ])('follows the words when somebody writes %s', async (_what, write, begins) => {
      await review(dark, () => write(text(store)));

      expect(shown(fragment())[0]).toStartWith(begins);
    });

    it.each([
      ['corrects them', (t: Y.XmlText) => (t.delete(9, 4), t.insert(9, 'dark'))],
      ['writes in the middle of them', (t: Y.XmlText) => t.insert(11, 'n')],
      ['makes them part of a longer word', (t: Y.XmlText) => t.insert(13, 'ish')],
      ['deletes them', (t: Y.XmlText) => t.delete(8, 5)],
      ['deletes the text', (t: Y.XmlText) => t.delete(0, t.length)],
    ])('leaves the suggestion out when somebody %s', async (_what, write) => {
      const suggestions = await review(dark, () => write(text(store)));

      expect(suggestions).toEqual([]);
      expect(shown(fragment()).join()).not.toContain('[');
    });

    it('leaves it out when the whole paragraph is gone', async () => {
      const suggestions = await review(dark, () => fragment().delete(0, 1));

      expect(suggestions).toEqual([]);
      expect(shown(fragment())).toEqual(['The end.']);
    });

    it('marks the document that is open by then', async () => {
      // The server drops a document that nobody has open, and loads it anew
      const dropped = store;

      await review(dark, () => {
        store = new Y.Doc();
        Y.applyUpdate(store, Y.encodeStateAsUpdate(dropped));
      });

      expect(shown(fragment())).toEqual(['It was a [drak] and stormy night.', 'The end.']);
      expect(shown(dropped.getXmlFragment('prosemirror'))[0]).not.toContain('[');
    });
  });
});
