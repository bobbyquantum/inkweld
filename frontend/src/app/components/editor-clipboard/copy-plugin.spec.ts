import { extendedSchema } from '@components/element-ref/extended-schema';
import { type Mark, type Node } from 'prosemirror-model';
import {
  AllSelection,
  EditorState,
  NodeSelection,
  type Selection,
  TextSelection,
} from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClipboardPlugin } from './clipboard-plugin';
import { createCopyPlugin, NOTES_FORMAT } from './copy-plugin';

const { paragraph, hard_break, blockquote, elementRef } = extendedSchema.nodes;
const { speech, parenthetical, dialogue } = extendedSchema.nodes;
const { comment, auto_review, strong } = extendedSchema.marks;
const text = extendedSchema.text.bind(extendedSchema);

/** A clipboard with everything that a browser would keep. */
class Clipboard {
  readonly files: File[] = [];
  private readonly contents = new Map<string, string>();

  get html(): string {
    return this.getData('text/html');
  }
  get text(): string {
    return this.getData('text/plain');
  }

  getData(type: string): string {
    return this.contents.get(type) ?? '';
  }
  setData(type: string, content: string): void {
    this.contents.set(type, content);
  }
  clearData(): void {
    this.contents.clear();
  }
  /** What is left when it went through something that only knows HTML. */
  onlyHtml(): Clipboard {
    const other = new Clipboard();
    other.setData('text/html', this.html);
    return other;
  }
}

/** A paragraph as another program shows it: its text without the elements. */
function shownIn(html: string): string[] {
  const page = document.createElement('div');
  page.innerHTML = html;
  return [...page.querySelectorAll('p')].map(({ textContent }) => textContent);
}

const mention = (displayText: string, attrs = {}): Node =>
  elementRef.create({
    elementId: `el-${displayText}`,
    elementType: 'WORLDBUILDING',
    displayText,
    originalName: displayText,
    ...attrs,
  });

const line = (speakerName: string, said: string, attrs = {}, how?: string) => {
  const words = (written: string) => (written ? text(written) : []);
  return speech.create({ speakerName, ...attrs }, [
    ...(how === undefined ? [] : [parenthetical.create(null, words(how))]),
    dialogue.create(null, words(said)),
  ]);
};

describe('what is copied from a chapter', () => {
  let views: EditorView[];
  let project: string | null;

  beforeEach(() => {
    views = [];
    project = 'alice/novel';
  });

  afterEach(() => {
    views.forEach(view => view.destroy());
    vi.restoreAllMocks();
  });

  /** An open chapter of a project where "el-1" has been renamed. */
  function chapter(...blocks: Node[]): EditorView {
    const view = new EditorView(null, {
      state: EditorState.create({
        schema: extendedSchema,
        doc: blocks.length
          ? extendedSchema.node('doc', null, blocks)
          : undefined,
        plugins: [
          createCopyPlugin(extendedSchema, {
            projectKey: () => project,
            speakerName: ({ id, name }) =>
              id === 'el-1' ? 'Mara Vance' : name || 'Unknown',
          }),
          createClipboardPlugin(),
        ],
      }),
      handleScrollToSelection: () => true,
    });
    views.push(view);
    return view;
  }

  function give(view: EditorView, kind: string, data: Clipboard): void {
    const event = new Event(kind, { bubbles: true, cancelable: true });
    Object.assign(
      event,
      /copy|cut|paste/.test(kind)
        ? { clipboardData: data }
        : { dataTransfer: data }
    );
    view.dom.dispatchEvent(event);
  }

  function copySelected(view: EditorView, selection: Selection): Clipboard {
    view.dispatch(view.state.tr.setSelection(selection));
    const clipboard = new Clipboard();
    give(view, 'copy', clipboard);
    return clipboard;
  }

  /** Copy a part of a chapter, or all of it. */
  function copy(view: EditorView, from?: number, to?: number): Clipboard {
    const { doc } = view.state;
    return copySelected(
      view,
      from === undefined
        ? new AllSelection(doc)
        : TextSelection.create(doc, from, to)
    );
  }

  function pasted(clipboard: Clipboard, view = chapter()): Node {
    give(view, 'paste', clipboard);
    return view.state.doc;
  }

  describe('without formatting', () => {
    it('has the names that stand for an element, and line breaks', () => {
      const { text: copied } = copy(
        chapter(
          paragraph.create(null, [
            mention('Mara'),
            text(' gave the key to '),
            mention('Old Tom'),
            text(' and left.'),
            hard_break.create(),
            text('Nobody saw them go.'),
          ])
        )
      );

      expect(copied).toBe(
        'Mara gave the key to Old Tom and left.\nNobody saw them go.'
      );
    });

    it('has the name alone when that is all somebody copies', () => {
      const view = chapter(
        paragraph.create(null, [text('To '), mention('Tom')])
      );

      expect(copy(view, 4, 5).text).toBe('Tom');
      const clicked = NodeSelection.create(view.state.doc, 4);
      expect(copySelected(view, clicked).text).toBe('Tom');
    });

    it('keeps the empty lines, also in a quote', () => {
      const { text: copied } = copy(
        chapter(
          blockquote.create(null, [
            paragraph.create(null, text('One')),
            paragraph.create(),
            paragraph.create(null, text('Two')),
          ]),
          paragraph.create(null, text('Three'))
        )
      );

      expect(copied).toBe('One\n\n\n\nTwo\n\nThree');
    });

    it('says who speaks, and how', () => {
      const { text: copied } = copy(
        chapter(
          line('Mara', 'Then fix it.', { speakerId: 'el-1' }, 'not turning'),
          line('Tom', 'I tried.', { extension: 'os' }),
          paragraph.create(null, text('A door.')),
          line('', 'Who is there?', {}, '')
        )
      );

      expect(copied.split('\n\n')).toEqual([
        'Mara Vance: (not turning) Then fix it.',
        'Tom (O.S.): I tried.',
        'A door.',
        'Unknown: Who is there?',
      ]);
      expect(copy(chapter(line('Tom', 'I tried.'))).text).toBe('Tom: I tried.');
    });

    it('has no name in front of a few words of a line', () => {
      const view = chapter(
        line('Tom', 'I tried.'),
        line('Mara', 'Again.', {}, 'tired')
      );

      expect(copy(view, 4, 9).text).toBe('tried');
      expect(copy(view, 14, 19).text).toBe('tired');
      expect(copy(view, 4, 17).text).toBe('Tom: tried.\n\nMara: (tir)');
      expect(copy(view, 16, 26).text).toBe('Mara: (red) Again');
    });
  });

  describe('for other programs', () => {
    it('says who speaks, and how', () => {
      const { html } = copy(
        chapter(
          line('Mara', 'Then fix it.', { speakerId: 'el-1' }, 'not turning'),
          line('Tom', 'I tried.', { extension: 'vo' }),
          line('', 'Who is there?', {}, '')
        )
      );

      expect(shownIn(html)).toEqual([
        'Mara Vance: (not turning)',
        'Then fix it.',
        'Tom (V.O.): I tried.',
        'Unknown: ',
        'Who is there?',
      ]);
    });

    it('says of an image where its file is, if there is a project', () => {
      const image = extendedSchema.nodes['image'].create({
        src: 'media:img-1',
      });
      const view = chapter(paragraph.create(null, image));

      expect(copy(view).html).toContain('data-project="alice/novel"');
      project = null;
      expect(copy(view).html).not.toContain('data-project');
    });

    it('says nothing of comments, suggestions and what a name stands for', () => {
      const { html } = copy(
        chapter(
          paragraph.create(null, [
            text('He wrote '),
            text('the letter', [
              comment.create({
                commentId: 'c-1',
                authorName: 'Alice Archer',
                preview: 'This is about my divorce',
                createdAt: 1_700_000_000_000,
                localOnly: true,
                messages: '[{"text":"This is about my divorce"}]',
              }),
            ]),
            text(' himself', [
              auto_review.create({
                id: 'r-1',
                message: 'Weak ending',
                suggestion: ' alone',
                original: ' himself',
              }),
            ]),
            text(' for '),
            mention('the stranger', {
              originalName: 'Lord Vane',
              relationshipNote: 'her father',
            }),
          ])
        )
      );

      expect(shownIn(html)).toEqual([
        'He wrote the letter himself for the stranger',
      ]);
      for (const secret of ['divorce', 'Archer', 'Weak', 'alone']) {
        expect(html).not.toContain(secret);
      }
      for (const secret of ['Vane', 'father', '17000', 'aria-', 'class=']) {
        expect(html).not.toContain(secret);
      }
    });
  });

  describe('pasted into a chapter', () => {
    const message = 'x'.repeat(50);
    const messages = `[{"text":"Too <soon>? \\"No\\" ${message}"}]`;
    const note = comment.create({
      commentId: 'c-1',
      authorName: 'Alice',
      preview: 'Too <soon>?',
      messageCount: 2,
      createdAt: 1_700_000_000_000,
      localOnly: true,
      messages,
    });
    const onServer = comment.create({
      commentId: 'c-2',
      messageCount: 3,
      resolved: true,
      createdAt: 1_700_000_000_000,
    });
    const suggestion = auto_review.create({
      id: 'r-1',
      message: 'Weak ending',
      suggestion: 'alone',
      original: 'himself',
      severity: 'warning',
    });
    const everything = [
      line('Mara', 'Then fix it.', { speakerId: 'el-1' }, 'not turning'),
      line('Tom', '', { extension: 'os' }),
      paragraph.create(null, [
        text('He wrote ', [note]),
        text('the ', [note, strong.create()]),
        text('letter', [onServer]),
        text(' '),
        text('himself', [suggestion]),
        mention('the stranger', {
          originalName: 'Lord Vane',
          relationshipNote: 'her father',
        }),
        mention('Tom'),
        hard_break.create(),
        text('today.'),
      ]),
    ];

    it('is as it was, also in another window', () => {
      const from = chapter(...everything);

      expect(pasted(copy(from)).toJSON()).toEqual(from.state.doc.toJSON());
    });

    it('is as it was after it was cut out', () => {
      const from = chapter(...everything);
      const before = from.state.doc.toJSON() as unknown;
      from.dispatch(
        from.state.tr.setSelection(new AllSelection(from.state.doc))
      );
      const clipboard = new Clipboard();

      give(from, 'cut', clipboard);
      expect(from.state.doc.textContent).toBe('');

      expect(pasted(clipboard, from).toJSON()).toEqual(before);
    });

    it('is as it was after it was dragged to another window', () => {
      const from = chapter(...everything);
      from.dispatch(
        from.state.tr.setSelection(new AllSelection(from.state.doc))
      );
      vi.spyOn(from, 'posAtCoords').mockReturnValue(null);
      const dragged = new Clipboard();
      give(from, 'dragstart', dragged);

      const to = chapter();
      vi.spyOn(to, 'posAtCoords').mockReturnValue({
        pos: 1,
        inside: 0,
        affinity: 1,
      });
      give(to, 'drop', dragged);

      // The empty paragraph of the other chapter stays behind it.
      expect(to.state.doc.children.slice(0, -1)).toEqual(
        from.state.doc.children
      );
    });

    it.each([
      ['a conversation', line('Mara', 'Then fix it.', {}, 'not turning')],
      ['a comment', paragraph.create(null, text('He wrote', [note]))],
      ['one word of it', paragraph.create(null, text('He'))],
    ])('is as it was when it is only %s', (_what, block) => {
      const from = chapter(block);

      expect(pasted(copy(from)).toJSON()).toEqual(from.state.doc.toJSON());
    });

    it('writes each note once, and only what is one', () => {
      const clipboard = copy(chapter(...everything));

      const notes = clipboard.getData(NOTES_FORMAT);
      expect(notes.split(message)).toHaveLength(2);
      expect(Object.values(JSON.parse(notes) as object)).toEqual([
        {
          'data-comment-author': 'Alice',
          'data-comment-preview': 'Too <soon>?',
          'data-comment-count': '2',
          'data-comment-created-at': '1700000000000',
          'data-comment-messages': messages,
        },
        {
          'data-comment-count': '3',
          'data-comment-created-at': '1700000000000',
          'data-comment-resolved': 'true',
        },
        {
          'data-auto-review-category': 'grammar',
          'data-auto-review-severity': 'warning',
          'data-auto-review-message': 'Weak ending',
          'data-auto-review-suggestion': 'alone',
        },
        {
          'data-original-name': 'Lord Vane',
          'data-relationship-note': 'her father',
        },
      ]);
    });

    it('has no notes if the text has none', () => {
      const view = chapter(...everything);
      copy(view);
      const setData = vi.spyOn(Clipboard.prototype, 'setData');

      copy(view, 2, 2);
      expect(setData).not.toHaveBeenCalled();
      copy(view, 2, 5);
      expect(setData.mock.calls.map(([type]) => type)).toEqual([
        'text/html',
        'text/plain',
      ]);
    });

    it('keeps the notes until the images of a text are stored', () => {
      vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
      const from = chapter(
        paragraph.create(null, text('letter', [note])),
        paragraph.create(null, text('himself', [suggestion]))
      );
      const [first, second] = [copy(from, 1, 7), copy(from, 9, 16)];
      const to = chapter();
      give(to, 'paste', first);
      give(to, 'paste', second);

      to.pasteHTML(first.html, new Event('paste') as ClipboardEvent);

      const [letter, himself, again] = to.state.doc.firstChild!.children;
      expect(letter.marks[0].attrs['messages']).toBe(messages);
      expect(himself.marks[0].attrs['message']).toBe('Weak ending');
      expect(again.toJSON()).toEqual(letter.toJSON());
    });

    it('keeps what the server knows if only the HTML arrives', () => {
      const doc = pasted(copy(chapter(...everything)).onlyHtml());

      const last = doc.lastChild!;
      expect(doc.firstChild!.textContent).toBe('not turningThen fix it.');
      expect(last.textContent).toBe('He wrote the letter himselftoday.');
      const isNote = ({ type }: Mark) => type !== strong;
      expect(
        last.children.flatMap(({ marks }) => marks.filter(isNote))
      ).toMatchObject([{ attrs: { commentId: 'c-2', localOnly: false } }]);
      expect(
        last.children
          .filter(({ type }) => type === elementRef)
          .map(({ attrs }) => [
            attrs['elementId'] as string,
            attrs['displayText'] as string,
            attrs['originalName'] as string,
          ])
      ).toEqual([
        ['el-the stranger', 'the stranger', ''],
        ['el-Tom', 'Tom', 'Tom'],
      ]);
    });

    it.each([
      ['no JSON', '{'],
      ['no notes', 'null'],
      ['no attributes', '{"1": null}'],
      ['an attribute of a page', '{"1": {"onclick": "alert(1)", "x y": "1"}}'],
      ['no text', '{"1": {"data-comment-count": 7}}'],
    ])('ignores notes from other pages: %s', (_what, notes) => {
      const clipboard = new Clipboard();
      clipboard.setData(
        'text/html',
        '<p><span data-comment-id="c-2" data-inkweld-note="1">letter</span></p>'
      );
      clipboard.setData(NOTES_FORMAT, notes);

      const [letter] = pasted(clipboard).firstChild!.children;

      expect(letter.text).toBe('letter');
      expect(letter.marks[0].attrs).toMatchObject({
        commentId: 'c-2',
        messageCount: 1,
      });
    });
  });
});
