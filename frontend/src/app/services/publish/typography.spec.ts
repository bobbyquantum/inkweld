import {
  BackmatterType,
  createDefaultPublishPlan,
  PublishFormat,
  type PublishPlan,
  PublishPlanItemType,
} from '@models/publish-plan';
import { describe, expect, it } from 'vitest';

import {
  smartenDocument,
  smartenSegments,
  smartenText,
  typesetElements,
  typesetEntries,
  typesetPlan,
  typographyLanguageFor,
} from './typography';
import type { RenderedWorldbuildingEntry } from './worldbuilding-publish-renderer.service';

describe('smartenText (English)', () => {
  it.each([
    ['"Hello," she said.', '“Hello,” she said.'],
    ['She said, "Go."', 'She said, “Go.”'],
    ["It's Tom's dog.", 'It’s Tom’s dog.'],
    ["'Hello,' he said.", '‘Hello,’ he said.'],
    ['"He said \'run\'."', '“He said ‘run’.”'],
    ['"\'Quoted\' text"', '“‘Quoted’ text”'],
    ["the dogs' bowls", 'the dogs’ bowls'],
    ["'Tis the season, 'em all", '’Tis the season, ’em all'],
    ["the '90s were fun", 'the ’90s were fun'],
    ['("aside")', '(“aside”)'],
    ['wait—"what?"', 'wait—“what?”'],
  ])('%s', (input, expected) => {
    expect(smartenText(input, 'en')).toBe(expected);
  });

  it('turns hyphen runs into dashes', () => {
    expect(smartenText('wait--what', 'en')).toBe('wait—what');
    expect(smartenText('wait---what', 'en')).toBe('wait—what');
    expect(smartenText('a - b', 'en')).toBe('a – b');
    expect(smartenText('well-known 1-2', 'en')).toBe('well-known 1-2');
  });

  it('is idempotent on already curly text', () => {
    const curly = '“It’s fine” — really';
    expect(smartenText(curly, 'en')).toBe(curly);
  });

  it('leaves text without quotes alone', () => {
    expect(smartenText('plain text', 'en')).toBe('plain text');
  });
});

describe('smartenText (other languages)', () => {
  it('uses German low-high quotes and spaced en dashes', () => {
    expect(smartenText('"Hallo" -- sagte er', 'de')).toBe('„Hallo“ – sagte er');
  });

  it('uses French guillemets with no-break spaces', () => {
    expect(smartenText('Il dit "oui".', 'fr-CA')).toBe('Il dit « oui ».');
  });

  it('uses Spanish angle quotes', () => {
    expect(smartenText('"Hola"', 'es')).toBe('«Hola»');
  });

  it('uses Swedish right quotes on both sides', () => {
    expect(smartenText('"Hej"', 'sv')).toBe('”Hej”');
  });

  it('falls back to English for unknown languages', () => {
    expect(smartenText('"x"', 'xx')).toBe('“x”');
  });
});

describe('smartenText (which way a quote turns)', () => {
  it.each([
    ['en', '"I thought--" he said.', '“I thought—” he said.'],
    ['en', '"But I—" She stopped.', '“But I—” She stopped.'],
    [
      'en',
      'We left--"no," he said--at once.',
      'We left—“no,” he said—at once.',
    ],
    ['en', 'He turned--"...and then?"', 'He turned—“...and then?”'],
    ['en', `He left--"'No,' she said."`, 'He left—“‘No,’ she said.”'],
    ['en', 'I thought--" he said.', 'I thought—” he said.'],
    ['en', '\'She said "I am--"\' and', '‘She said “I am—”’ and'],
    ['en', 'He said "...no." Then', 'He said “...no.” Then'],
    ['de', '"Ich dachte --" sagte er', '„Ich dachte –“ sagte er'],
    ['fr', 'Il dit " oui ", puis', 'Il dit « oui », puis'],
  ])('%s: a speech that breaks off: %s', (language, input, expected) => {
    expect(smartenText(input, language)).toBe(expected);
  });

  it.each([
    ['it', "Un po' di pane, di' la verità", 'Un po’ di pane, di’ la verità'],
    ['es', "Es pa' mi, na' más", 'Es pa’ mi, na’ más'],
    ['fr', "La grand' rue", 'La grand’ rue'],
    ['de', "Ich hab' es, Hans' Haus", 'Ich hab’ es, Hans’ Haus'],
    ['de', "Er ruft: 'Komm!' und geht", 'Er ruft: ‚Komm!‘ und geht'],
    ['de', "'Hans' kommt, Hans' Haus", '‚Hans‘ kommt, Hans’ Haus'],
  ])('%s: letters left out at the end: %s', (language, input, expected) => {
    expect(smartenText(input, language)).toBe(expected);
  });

  it.each([
    ['nl', "'t Is 's avonds, 'zei' hij", '’t Is ’s avonds, ‘zei’ hij'],
    ['de', "'Im Haus', 's ist kalt", '‚Im Haus‘, ’s ist kalt'],
    ['de', "'Säen' und 'Neues'", '‚Säen‘ und ‚Neues‘'],
    ['pt', "'em casa', diz", '‘em casa’, diz'],
    ['en', "\u{1F600} 'tis me", '\u{1F600} ’tis me'],
  ])('%s: letters left out at the start: %s', (language, input, expected) => {
    expect(smartenText(input, language)).toBe(expected);
  });

  it.each([
    ['zh', '他说:"你好。"她说"走吧"了', '他说:“你好。”她说“走吧”了'],
    ['zh', "他说'你好'了,it's", '他说‘你好’了,it’s'],
    ['ja', '彼は"はい"と言った', '彼は「はい」と言った'],
    ['th', 'เขาพูดว่า"สวัสดี"แล้ว', 'เขาพูดว่า“สวัสดี”แล้ว'],
  ])('%s: quotes without blanks take turns', (language, input, expected) => {
    expect(smartenText(input, language)).toBe(expected);
  });
});

describe('smartenText (figures and addresses)', () => {
  it.each([
    [`He is 5'10", or 5' 10½".`, 'He is 5′10″, or 5′ 10½″.'],
    [`6' tall with a 2.5" scar`, '6′ tall with a 2.5″ scar'],
    [`a 6'x4' rug, an 8"x10" photo`, 'a 6′x4′ rug, an 8″x10″ photo'],
    [`51°30'12"N, 0°7'W`, '51°30′12″N, 0°7′W'],
    [`"He's 5'10", she said, "or so."`, '“He’s 5′10”, she said, “or so.”'],
    [`"He's 5'10"," she said.`, '“He’s 5′10″,” she said.'],
    [`"He's 5'10½"," she said.`, '“He’s 5′10½″,” she said.'],
    [`"5'10" or 5'11"," she said.`, '“5′10″ or 5′11″,” she said.'],
    [`"I am 12" she said`, '“I am 12” she said'],
    [`'I am 12', he said`, '‘I am 12’, he said'],
    [`the 1990's, the '90's, 1'000'000`, 'the 1990’s, the ’90’s, 1’000’000'],
    [`the class of '45'`, 'the class of ’45’'],
    [`it ended in 1945"`, 'it ended in 1945”'],
  ])('%s', (input, expected) => {
    expect(smartenText(input, 'en')).toBe(expected);
  });

  it('leaves a figure in a language without blanks to the quotes', () => {
    expect(smartenText('有 3"组"', 'zh')).toBe('有 3“组”');
  });

  it('keeps web addresses as they are', () => {
    expect(
      smartenText('"See https://a.org/b--c\'d," or www.a--b.org -- "now"')
    ).toBe("“See https://a.org/b--c'd,” or www.a--b.org — “now”");
  });

  it('takes each line for itself', () => {
    expect(smartenText("'Komm\nHans' Haus", 'de')).toBe('‚Komm\nHans’ Haus');
    // The hyphen at the start of a line is a bullet.
    expect(smartenText('a - b\n- c - d', 'en')).toBe('a – b\n- c – d');
  });
});

describe('smartenSegments', () => {
  it('keeps context across pieces and splits the result back', () => {
    expect(smartenSegments(['"Hello ', 'world', '"'], 'en')).toEqual([
      '“Hello ',
      'world',
      '”',
    ]);
  });

  it('opens a quote that follows an emphasised word', () => {
    expect(smartenSegments(['It was ', null, ' "odd"'], 'en')).toEqual([
      'It was ',
      null,
      ' “odd”',
    ]);
  });

  it('keeps lengths aligned when dashes shrink', () => {
    expect(smartenSegments(['a--', 'b'], 'en')).toEqual(['a—', 'b']);
  });
});

describe('smartenDocument', () => {
  it('converts ProseMirror JSON text across marks without mutating input', () => {
    const doc = [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: '"Don\'t ' },
          { type: 'text', text: 'stop', marks: [{ type: 'italic' }] },
          { type: 'text', text: '," she said.' },
        ],
      },
    ];
    const snapshot = JSON.stringify(doc);
    const result = smartenDocument(doc, 'en');
    expect(JSON.stringify(doc)).toBe(snapshot);
    expect(result[0].content.map(n => n.text).join('')).toBe(
      '“Don’t stop,” she said.'
    );
    expect(result[0].content[1].marks).toEqual([{ type: 'italic' }]);
  });

  it('converts the Yjs shape with string leaves', () => {
    const doc = [{ nodeName: 'paragraph', children: ['"Hi"'] }];
    expect(smartenDocument(doc, 'en')[0].children).toEqual(['“Hi”']);
  });

  it('skips code blocks and code-marked text', () => {
    const doc = [
      { type: 'code_block', content: [{ type: 'text', text: 'say("hi")' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Run ' },
          { type: 'text', text: 'f("x")', marks: [{ type: 'code' }] },
          { type: 'text', text: ' now -- "ok"' },
        ],
      },
    ];
    const result = smartenDocument(doc, 'en');
    expect(result[0].content[0].text).toBe('say("hi")');
    expect(result[1].content[1].text).toBe('f("x")');
    expect(result[1].content[2].text).toBe(' now — “ok”');
  });

  it('recurses into nested blocks', () => {
    const doc = {
      type: 'blockquote',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: "it's" }] },
      ],
    };
    expect(smartenDocument(doc, 'en').content[0].content[0].text).toBe('it’s');
  });
});

describe('smartenDocument (linked elements and line breaks)', () => {
  interface Inline {
    type: string;
    text?: string;
    attrs?: { elementId: string; displayText: string };
  }
  const text = (value: string): Inline => ({ type: 'text', text: value });
  const link = (displayText: string): Inline => ({
    type: 'elementRef',
    attrs: { elementId: 'e1', displayText },
  });
  const lineBreak: Inline = { type: 'hard_break' };
  /** What a reader sees of a paragraph. */
  const read = (...content: Inline[]) =>
    smartenDocument([{ type: 'paragraph', content }], 'en')[0]
      .content.map(node => node.text ?? node.attrs?.displayText ?? '\n')
      .join('');

  it('reads the name of a linked element as words', () => {
    expect(read(link('Ada'), text("'s oar"))).toBe('Ada’s oar');
    expect(read(text('"Where is '), link('Ada'), text('" he asked'))).toBe(
      '“Where is Ada” he asked'
    );
    expect(read(text('"'), link('Ada'), text('!" "'), link('Bo'))).toBe(
      '“Ada!” “Bo'
    );
  });

  it('curls the quotes in the name, also when nothing stands beside it', () => {
    expect(read(link("Sam O'Neil"))).toBe('Sam O’Neil');
    expect(read(text('to '), link('"Red" Tom'))).toBe('to “Red” Tom');
  });

  it('keeps everything else about the linked element', () => {
    const doc = [{ type: 'paragraph', content: [link("Sam's")] }];
    expect(smartenDocument(doc, 'en')[0].content[0]).toEqual(link('Sam’s'));
    expect(doc[0].content[0]).toEqual(link("Sam's"));
  });

  it('knows the end of a line for a blank', () => {
    expect(
      read(text('"I was--"'), lineBreak, text('"No."'), lineBreak, text('- x'))
    ).toBe('“I was—”\n“No.”\n- x');
  });
});

describe('typographyLanguageFor', () => {
  const plan = (format: PublishFormat, extra = {}, language = 'fr') =>
    ({
      format,
      metadata: { language },
      options: { ...extra },
    }) as unknown as PublishPlan;

  it('defaults on for typeset formats and off for Markdown', () => {
    expect(typographyLanguageFor(plan(PublishFormat.EPUB))).toBe('fr');
    expect(typographyLanguageFor(plan(PublishFormat.PDF_SIMPLE))).toBe('fr');
    expect(typographyLanguageFor(plan(PublishFormat.HTML))).toBe('fr');
    expect(typographyLanguageFor(plan(PublishFormat.MARKDOWN))).toBeNull();
  });

  it('honours an explicit choice', () => {
    expect(
      typographyLanguageFor(
        plan(PublishFormat.EPUB, { typographicQuotes: false })
      )
    ).toBeNull();
    expect(
      typographyLanguageFor(
        plan(PublishFormat.MARKDOWN, { typographicQuotes: true })
      )
    ).toBe('fr');
  });

  it('falls back to English without a language', () => {
    expect(typographyLanguageFor(plan(PublishFormat.EPUB, {}, ''))).toBe('en');
  });
});

describe('typesetPlan', () => {
  const plan: PublishPlan = {
    ...createDefaultPublishPlan('The "Demo"', "Sam O'Neil"),
    items: [
      {
        id: 'bm',
        type: PublishPlanItemType.Backmatter,
        contentType: BackmatterType.Acknowledgments,
        customTitle: "Writer's thanks",
        customContent: '"Thanks"',
      },
    ],
  };

  it('curls quotes in titles and typed pages like in the text', () => {
    const typeset = typesetPlan(plan);
    expect(typeset.metadata.title).toBe('The “Demo”');
    expect(typeset.metadata.author).toBe('Sam O’Neil');
    expect(typeset.items[0]).toMatchObject({
      customTitle: 'Writer’s thanks',
      customContent: '“Thanks”',
    });
    expect(typesetElements([{ name: "Sam's" }], 'en')[0].name).toBe('Sam’s');
  });

  it('leaves them alone when typographic quotes are off', () => {
    const straight = {
      ...plan,
      options: { ...plan.options, typographicQuotes: false },
    };
    expect(typesetPlan(straight)).toBe(straight);
    expect(typesetElements([{ name: "Sam's" }], null)[0].name).toBe("Sam's");
  });
});

describe('typesetEntries', () => {
  const entry: RenderedWorldbuildingEntry = {
    elementId: 'e1',
    title: 'Ada "Red" Quill',
    schemaLabel: "Sailor's log",
    layout: 'card',
    description: '"Never again."',
    imageRef: "media://ada's.png",
    tabs: [
      {
        key: 'basics',
        label: "Ada's basics",
        fields: [
          {
            key: 'height',
            label: "Height 'bare'",
            rawValue: `5'10"`,
            displayValue: `5'10"`,
            type: 'text',
          },
          {
            key: 'notes',
            label: 'Notes',
            rawValue: '- "One"\n- two -- three',
            displayValue: '- "One"\n- two -- three',
            type: 'textarea',
          },
          {
            key: 'friends',
            label: 'Friends',
            rawValue: ['e2'],
            displayValue: "Sam O'Neil",
            type: 'relationship',
            links: [{ id: 'e2', name: "Sam O'Neil" }],
          },
        ],
      },
    ],
  };

  it('typesets every text of a character or place, but not its values', () => {
    const [typeset] = typesetEntries([entry], 'en');
    expect(typeset).toMatchObject({
      title: 'Ada “Red” Quill',
      schemaLabel: 'Sailor’s log',
      description: '“Never again.”',
      imageRef: "media://ada's.png",
    });
    expect(typeset.tabs[0].label).toBe('Ada’s basics');
    const [height, notes, friends] = typeset.tabs[0].fields;
    expect(height).toMatchObject({
      label: 'Height ‘bare’',
      rawValue: `5'10"`,
      displayValue: '5′10″',
    });
    // The hyphens at the start of a line are bullets.
    expect(notes.displayValue).toBe('- “One”\n- two — three');
    expect(friends).toMatchObject({
      displayValue: 'Sam O’Neil',
      links: [{ id: 'e2', name: 'Sam O’Neil' }],
    });
  });

  it('copes with an entry that has no description and no kind', () => {
    const bare = { ...entry, description: undefined, schemaLabel: undefined };
    const [typeset] = typesetEntries([bare], 'en');
    expect(typeset.description).toBeUndefined();
    expect(typeset.schemaLabel).toBeUndefined();
  });

  it('leaves them alone when typographic quotes are off', () => {
    const entries = [entry];
    expect(typesetEntries(entries, null)).toBe(entries);
  });
});
