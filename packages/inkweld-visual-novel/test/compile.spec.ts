import { describe, expect, it } from 'vitest';

import {
  compileNovel,
  createNovelConfig,
  type DocNode,
  fillPlaceholders,
  formatTarget,
  parseTarget,
  placeholdersIn,
  textOf,
} from '../src';
import {
  choice,
  jump,
  novel,
  p,
  passage,
  playThrough,
  say,
  step,
  variable,
  words,
} from './helpers';

describe('targets', () => {
  it.each(['', '@choices', '@next', '@end', 'foundry', 'chapter:c1', 'chapter:c1#foundry'])(
    'reads and writes "%s"',
    (target) => {
      expect(formatTarget(parseTarget(target))).toBe(target);
    },
  );
  it('does not mistake inherited property names for special targets', () => {
    expect(parseTarget('toString')).toEqual({ to: 'passage', id: 'toString' });
  });
});

describe('story blocks inside a quote', () => {
  const quote = (...content: DocNode[]): DocNode => ({ type: 'blockquote', content });

  it('keeps the lines, choices and passages in it', () => {
    const { story, issues } = novel({
      c1: [
        p('A letter.'),
        quote(say('Guide', 'Read it.')),
        quote(choice('Down', { target: 'down' }), choice('Up', { target: '@end' })),
        quote(passage('down', 'Down'), p('Only barrels.')),
      ],
    });
    const [chapter] = story.chapters;
    expect(chapter.steps.map(({ type }) => type)).toEqual([
      'narration',
      'line',
      'menu',
      'return',
      'narration',
      'return',
    ]);
    expect(chapter.passages.map(({ id }) => id)).toEqual(['down']);
    expect(issues).toEqual([]);
  });

  it('leaves a quote of plain text as it is', () => {
    const { story } = novel({ c1: [quote(p('One.'), p('Two.'))] });
    expect(story.chapters[0].steps.slice(0, -1)).toEqual([
      { type: 'narration', text: [{ text: 'One.' }] },
      { type: 'narration', text: [{ text: 'Two.' }] },
    ]);
  });
});

describe('text', () => {
  it('keeps styles, line breaks and references, and trims the ends', () => {
    const node: DocNode = {
      type: 'paragraph',
      content: [
        { type: 'text', text: '  Hello ' },
        {
          type: 'text',
          text: 'there',
          marks: [{ type: 'strong' }, { type: 'em' }, { type: 'link' }],
        },
        { type: 'hard_break' },
        { type: 'elementRef', attrs: { displayText: 'Juno' } },
        { type: 'text', text: '. ' },
      ],
    };
    expect(textOf(node)).toEqual([
      { text: 'Hello ' },
      { text: 'there', style: 'bi' },
      { text: '\nJuno.' },
    ]);
  });

  it('finds and fills placeholders, leaving unknown ones alone', () => {
    expect(placeholdersIn('Hi {name}, {not this} {x1}')).toEqual(['name', 'x1']);
    expect(fillPlaceholders('Hi {name} {x}', (n) => (n === 'name' ? 'Dubs' : undefined))).toBe(
      'Hi Dubs {x}',
    );
  });
});

describe('compiling a chapter', () => {
  it('turns every kind of prose block into something to read', () => {
    const { story, issues } = novel({
      a: [
        { type: 'heading', content: words('Chapter a') },
        { type: 'heading', content: words('The pad') },
        p('Dust.'),
        p(''),
        {
          type: 'bullet_list',
          content: [
            { type: 'list_item', content: [p('One')] },
            { type: 'list_item', content: [p('Two')] },
          ],
        },
        { type: 'blockquote', content: [p('Quoted')] },
        {
          type: 'paragraph',
          content: [{ type: 'image', attrs: { src: 'media:x', alt: 'Pad' } }],
        },
        { type: 'horizontal_rule' },
        say('Juno', 'Welcome.', 'forced cheer', { extension: 'os' }),
        say('Juno', ''),
      ],
    });
    expect(issues).toEqual([]);
    expect(story.chapters[0].steps).toEqual([
      { type: 'heading', text: [{ text: 'The pad' }] },
      { type: 'narration', text: [{ text: 'Dust.' }] },
      { type: 'narration', text: [{ text: '• ' }, { text: 'One' }] },
      { type: 'narration', text: [{ text: '• ' }, { text: 'Two' }] },
      { type: 'narration', text: [{ text: 'Quoted' }] },
      { type: 'picture', src: 'media:x', alt: 'Pad' },
      { type: 'break' },
      {
        type: 'line',
        speaker: 'name:juno',
        text: [{ text: 'Welcome.' }],
        note: 'forced cheer',
        unseen: 'os',
      },
      { type: 'return' },
    ]);
  });

  it('groups neighbouring choices, ignoring blank lines between them', () => {
    const { story } = novel({
      a: [
        choice('A'),
        p(''),
        choice('B', { once: 'true', locked: 'hide' }),
        p('Then'),
        choice('C'),
      ],
    });
    const menus = story.chapters[0].steps.filter((s) => s.type === 'menu');
    expect(menus.map((m) => m.choices.length)).toEqual([2, 1]);
    expect(menus[0].choices[1]).toMatchObject({ once: true, hide: true });
  });

  it('does not join a choice after "end if" to one inside it', () => {
    const compiled = novel(
      {
        a: [step('if', { when: 'met' }), choice('A'), step('endif'), choice('B')],
      },
      { variables: [variable('met', false)] },
    );
    expect(playThrough(compiled)).toEqual(['# Chapter a', 'B']);
  });
});

describe('the cast', () => {
  it('uses linked names and pictures, then the config over both', () => {
    const { story } = compileNovel({
      id: 'n',
      name: 'N',
      config: {
        ...createNovelConfig(),
        cast: [
          {
            key: 'id:juno',
            color: '#112233',
            side: 'left',
            portrait: '',
            expressions: [
              { name: 'wry', image: 'wry.png' },
              { name: ' ', image: 'x' },
            ],
          },
        ],
        protagonist: 'name:dubs',
      },
      chapters: [
        {
          id: 'a',
          title: 'A',
          content: [say('Old name', 'Hi', '', { speakerId: 'juno' })],
        },
      ],
      speakerName: (id) => (id === 'juno' ? 'Juno' : undefined),
      speakerImage: (id) => `media:${id}`,
    });
    expect(story.cast['id:juno']).toEqual({
      name: 'Juno',
      color: '#112233',
      side: 'left',
      portrait: 'media:juno',
      expressions: [{ name: 'wry', image: 'wry.png' }],
    });
    expect(story.cast['name:dubs']).toMatchObject({
      name: 'Dubs',
      portrait: '',
    });
  });
});

describe('problems', () => {
  const codes = (chapters: Record<string, DocNode[] | null>, config = {}) =>
    novel(chapters, config).issues.map((i) => [i.code, i.detail].filter(Boolean).join(' '));

  it('reports links that lead nowhere', () => {
    expect(
      codes({
        a: [
          choice('x', { target: 'gone' }),
          choice('y', { target: 'chapter:zz' }),
          choice('z', { target: 'chapter:b#gone' }),
          choice('fine', { target: 'chapter:b#here' }),
        ],
        b: [passage('here'), p('Hi')],
      }),
    ).toEqual(['brokenLink gone', 'brokenLink chapter:zz', 'brokenLink chapter:b#gone']);
  });

  it('says where a problem is', () => {
    const { issues } = novel({
      a: [p('x'), passage('one'), choice('y', { when: 'trust >' })],
    });
    expect(issues).toEqual([
      {
        code: 'badExpression',
        severity: 'error',
        chapterId: 'a',
        block: 2,
        passageId: 'one',
        detail: 'trust >',
        error: 'unfinished',
      },
    ]);
  });

  it('reports undeclared variables wherever they are used', () => {
    expect(
      codes(
        {
          a: [
            p('Hello {who}'),
            step('set', { effects: 'known = other' }),
            step('if', { when: 'trust > 1' }),
            step('endif'),
          ],
        },
        { variables: [variable('known', false)] },
      ),
    ).toEqual(['unknownVariable who', 'unknownVariable other', 'unknownVariable trust']);
  });

  it('takes the label of a variable in braces for its name', () => {
    const { story, issues } = novel(
      { a: [p('Good evening, {Reader’s name}. {TRUST} {Met Mara}')] },
      {
        variables: [
          variable('name', 'Ines', { label: "Reader's name" }),
          variable('trust', 0, { label: 'Trust' }),
          variable('met_mara', false, { label: 'Knows Mara' }),
        ],
      },
    );
    expect(issues).toEqual([]);
    expect(story.chapters[0].steps[0]).toMatchObject({
      text: [{ text: 'Good evening, {name}. {trust} {met_mara}' }],
    });
  });

  it('warns about a label in braces that nothing has', () => {
    expect(codes({ a: [p('Hello {old label}, {3 dots…} {x}')] })).toEqual([
      'unknownVariable x',
      'unknownVariable old label',
    ]);
  });

  it('warns about steps that are not filled in yet', () => {
    expect(codes({ a: [p('x'), step('jump'), step('set'), step('if'), step('endif')] })).toEqual([
      'unfinishedStep jump',
      'unfinishedStep set',
      'unfinishedStep if',
    ]);
  });

  it('checks passages named in seen()', () => {
    expect(
      codes({
        a: [jump('p', { when: 'seen("p") or seen("a") or seen("q")' }), passage('p'), p('x')],
      }),
    ).toEqual(['unknownPassageInCondition q']);
  });

  it('reports a step it does not know', () => {
    expect(codes({ a: [step('goto', { target: 'p' }), p('x')] })).toEqual(['unknownStep goto']);
  });

  it('reports structure mistakes and still compiles', () => {
    expect(
      codes({
        a: [
          step('else'),
          step('endif'),
          choice(''),
          step('if', { when: 'true' }),
          p('x'),
          passage('p'),
          p('y'),
          passage('p'),
          passage(''),
        ],
        b: [],
        c: null,
      }),
    ).toEqual([
      'strayStep else',
      'strayStep endif',
      'emptyChoice',
      'unclosedIf',
      'duplicatePassage p',
      'passageWithoutId',
      'emptyChapter',
      'missingChapter Chapter c',
    ]);
    expect(codes({})).toEqual(['noChapters']);
  });
});

describe('what readers see of the words', () => {
  const bold = (text: string): DocNode => ({ type: 'text', text, marks: [{ type: 'strong' }] });
  const coins = variable('coins', 10);

  it('finds a value when only part of the braces is bold', () => {
    const line: DocNode = {
      type: 'paragraph',
      content: [...words('You have {'), bold('coins'), ...words('} left, '), bold('friend')],
    };
    const { story, issues } = novel({ a: [line] }, { variables: [coins] });
    expect(story.chapters[0].steps[0]).toEqual({
      type: 'narration',
      text: [{ text: 'You have {coins} left, ' }, { text: 'friend', style: 'b' }],
    });
    expect(issues).toEqual([]);
  });

  it('leaves braces without a name in them alone', () => {
    const { story } = novel({ a: [p('He muttered {…}')] }, { variables: [coins] });
    expect(story.chapters[0].steps[0]).toMatchObject({ text: [{ text: 'He muttered {…}' }] });
  });

  it('shows a picture in a line of dialogue after it, or alone', () => {
    const image: DocNode = { type: 'image', attrs: { src: 'map.png', alt: 'A map' } };
    const withPicture = (text: string): DocNode => ({
      ...say('Guide', text),
      content: [{ type: 'dialogue', content: [...words(text), image] }],
    });
    const { story } = novel({ a: [withPicture('Look.'), withPicture('')] });
    expect(story.chapters[0].steps.map(({ type }) => type)).toEqual([
      'line',
      'picture',
      'picture',
      'return',
    ]);
  });
});

describe('names in seen()', () => {
  const asks = (id: string) => step('jump', { target: '@next', when: `seen("${id}")` });
  const codes = (chapters: Record<string, DocNode[]>) =>
    novel(chapters).issues.map(({ code, detail }) => `${code}: ${detail}`);

  it('accepts one that means a single place', () => {
    const b = [passage('leave'), p('x')];
    const c = [passage('leave'), p('y'), asks('leave'), asks('b'), asks('b#leave')];
    expect(codes({ b, c })).toEqual([]);
  });

  it('reports one that several other chapters have, or none', () => {
    const leave = [passage('leave'), p('x')];
    expect(codes({ a: leave, b: leave, c: [asks('leave'), asks('gone'), asks('a#gone')] })).toEqual(
      [
        'ambiguousPassageInCondition: leave',
        'unknownPassageInCondition: gone',
        'unknownPassageInCondition: a#gone',
      ],
    );
  });
});
