import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type PublishMetadata } from '@models/publish-plan';
import {
  createDefaultPublishStyles,
  type DocNodeKey,
  type PageStyle,
  type PublishStyles,
} from '@models/publish-style';
import { type TextDirection } from '@utils/text-direction';
import { beforeEach, describe, expect, it } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { PublishTypstEmitterService } from './publish-typst-emitter.service';

type Change = (styles: PublishStyles) => void;

/**
 * The PDF generator puts these rules before the text of a book. How the pages
 * look with them can only be seen in a PDF; the tests say which numbers of a
 * plan go where.
 */
describe('PublishTypstEmitterService', () => {
  let service: PublishTypstEmitterService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [provideZonelessChangeDetection(), PublishTypstEmitterService],
    });
    service = TestBed.inject(PublishTypstEmitterService);
  });

  /** All rules for the styles of a new plan with `change`. */
  function emit(change?: Change, direction: TextDirection = 'ltr'): string {
    const styles = createDefaultPublishStyles();
    // The space between two lines is 0.5em in all tests.
    styles.baseText.lineHeight = 1.5;
    change?.(styles);
    return service.emitPreamble(styles, direction);
  }

  /** The rule, or the function, that begins with `start`. */
  function rule(
    start: string,
    change?: Change,
    direction?: TextDirection
  ): string {
    const rules = emit(change, direction).split(/\n\n(?=#)/);
    const found = rules.filter(text => text.startsWith(start));
    expect(found, `rules that begin with “${start}”`).toHaveLength(1);
    return found[0];
  }

  const withPage =
    (changes: Partial<PageStyle>): Change =>
    styles =>
      Object.assign(styles.page, changes);
  const withNode =
    (key: DocNodeKey, style: PublishStyles['nodes'][DocNodeKey]): Change =>
    styles => {
      styles.nodes[key] = style;
    };

  it.each([null, undefined])('has rules for a plan with styles %s', styles => {
    const rules = service.emitPreamble(styles, 'ltr');

    expect(rules).toContain('#set page(');
    expect(rules).toContain('#set text(');
    expect(rules).not.toMatch(/undefined|NaN|null/);
  });

  describe('what the file says about the book', () => {
    const metadata: PublishMetadata = {
      title: 'The Inn',
      author: 'Ann Author',
      language: 'en',
    };
    const infoOf = (
      changes: Partial<PublishMetadata>,
      direction: TextDirection = 'ltr'
    ) => service.emitDocumentInfo({ ...metadata, ...changes }, direction);

    it('names its title, its author and what it is about', () => {
      const info = infoOf({
        title: 'The "Inn" #1',
        description: 'A tale.',
        keywords: ['sea', 'inn'],
      });

      expect(info).toContain(
        String.raw`#set document(title: "The \"Inn\" #1", author: "Ann Author", description: "A tale.", keywords: ("sea", "inn",))`
      );
    });

    it('leaves out what the plan does not say', () => {
      const info = infoOf({
        author: ' ',
        description: undefined,
        keywords: ['', 'sea'],
      });

      expect(info).toContain(
        '#set document(title: "The Inn", keywords: ("sea",))'
      );
    });

    it.each([
      ['de', ['#set text(lang: "de")']],
      [' PT-br ', ['#set text(lang: "pt")', '#set text(region: "BR")']],
      ['zh-Hant-TW', ['#set text(lang: "zh")', '#set text(region: "TW")']],
      ['en_GB', ['#set text(lang: "en")', '#set text(region: "GB")']],
      // Typst would stop at these.
      ['english', []],
      ['d"', []],
      ['', []],
      [undefined, []],
    ])('sets a text in the language %s with %s', (language, expected) => {
      const info = infoOf({ language: language });

      expect(info.match(/#set text\((?:lang|region).*\)/g) ?? []).toEqual(
        expected
      );
    });

    it.each(['ltr', 'rtl'] as const)(
      'says that a book is written %s, whatever its language is',
      direction => {
        expect(infoOf({ language: 'en' }, direction)).toContain(
          `\n#set text(dir: ${direction})\n`
        );
      }
    );
  });

  describe('the pages', () => {
    it.each([
      ['us-letter', 'paper: "us-letter"'],
      ['us-trade', 'width: 6in,\n  height: 9in'],
      ['a4', 'paper: "a4"'],
      ['a5', 'paper: "a5"'],
      ['b5', 'paper: "iso-b5"'],
      ['pocket', 'width: 4.25in,\n  height: 6.87in'],
      ['no such size', 'paper: "us-letter"'],
    ])('have the size %s', (size, expected) => {
      const page = withPage({ size: size as PageStyle['size'] });

      expect(rule('#set page(', page)).toContain(`#set page(\n  ${expected},`);
    });

    it.each([
      ['none', 'none'],
      ['numeric', '"1"'],
      ['roman', '"i"'],
      ['no such numbers', '"1"'],
    ])('are numbered with %s', (pageNumbers, expected) => {
      const page = withPage({
        pageNumbers: pageNumbers as PageStyle['pageNumbers'],
      });

      expect(rule('#set page(', page)).toContain(`numbering: ${expected},`);
    });

    it('have the margins of the plan', () => {
      const page = withPage({
        marginTop: 0.5,
        marginBottom: 1.25,
        marginInside: 2,
        marginOutside: 0,
      });

      expect(rule('#set page(', page)).toContain(
        'margin: (top: 0.5in, bottom: 1.25in, inside: 2in, outside: 0in)'
      );
    });

    it('have a single column in a plan that says nothing else', () => {
      for (const columns of [undefined, 1, 3]) {
        const rules = emit(withPage({ columns } as Partial<PageStyle>));

        expect(rules).not.toContain('columns: 2');
        expect(rules).not.toContain('#set columns(');
        // Only what spans two columns stands outside of them.
        expect(rules).not.toContain('scope: "parent"');
      }
    });

    it.each([
      [0.3, '0.3in'],
      [undefined, '0.25in'],
    ])('have two columns with %s inches between them', (columnGap, gap) => {
      const page = withPage({ columns: 2, columnGap });

      expect(rule('#set page(', page)).toMatch(/,\n {2}columns: 2,\n\)$/);
      expect(rule('#set columns(', page)).toBe(`#set columns(gutter: ${gap})`);
    });

    it('have no header unless the plan asks for one', () => {
      const page = withPage({ runningHeader: false });

      expect(rule('#set page(', page)).not.toContain('header:');
      expect(emit(page)).not.toContain('#let running-header');
    });

    it('have the title of their chapter as their header', () => {
      const page = withPage({ runningHeader: true, marginTop: 0.8 });

      expect(rule('#set page(', page)).toContain('header: running-header,');
      const header = rule('#let running-header', page);
      expect(header).toContain('heading.where(level: 1, outlined: true)');
      expect(header).toContain(
        'let opens = next != none and next.location().page() == here().page()\n'
      );
    });

    it('keep the header where a chapter begins further down', () => {
      const header = rule('#let running-header', styles => {
        Object.assign(styles.page, { runningHeader: true, marginTop: 0.8 });
        styles.structure.chapterTitle.pageBreakBefore = false;
      });

      expect(header).toContain(
        '== here().page() and next.location().position().y < 0.8in + 1em.to-absolute()'
      );
    });

    it('have neither header nor number nor columns before the book', () => {
      const page = rule('#let front-page(');

      expect(page).toContain('page(columns: 1, header: none,');
      expect(page).toContain('..if not numbered { (footer: none) }');
    });
  });

  describe('the text', () => {
    it('has lines exactly as high as their type is large', () => {
      expect(rule('#set text(top-edge')).toBe(
        '#set text(top-edge: 0.8em, bottom-edge: -0.2em)'
      );
    });

    it('is set in the letters of the plan', () => {
      const change: Change = styles =>
        Object.assign(styles.baseText, {
          font: 'serifBook',
          fontSize: 12,
          color: '#abcdef',
        });

      expect(emit(change)).toMatch(
        /\n#set text\(font: fonts\("EB Garamond"\), size: 12pt,.* fill: rgb\("#abcdef"\)\)\n/
      );
    });

    it.each([
      // Of two margins that meet, the larger one counts.
      [{ marginTop: 4, marginBottom: 10 }, 'spacing: 0.5em + 10pt'],
      [{ marginTop: 7 }, 'spacing: 0.5em + 7pt'],
      [{}, 'spacing: 0.5em + 0pt'],
    ])('sets paragraphs with the box %s apart by %s', (box, expected) => {
      expect(rule('#set par(', withNode('paragraph', { box }))).toContain(
        `leading: 0.5em, ${expected}, `
      );
    });

    it.each([
      ['justify', 'amount: 2em', 'justify: true'],
      ['left', 'amount: 2em', 'justify: false'],
      // An indent would push a centred line out of the middle.
      ['center', 'amount: 0em', 'justify: false'],
      ['right', 'amount: 0em', 'justify: false'],
    ] as const)('that is aligned %s has the %s', (align, indent, justify) => {
      const change: Change = styles =>
        Object.assign(styles.baseText, { align, firstLineIndent: 2 });
      const paragraph = rule('#set par(', change);

      expect(paragraph).toContain(indent);
      expect(paragraph).toContain(justify);
      expect(emit(change).match(/\n#set align\((\w+)\)\n/)?.[1]).toBe(
        // What a plan calls left is where the lines of a book begin.
        { left: 'start', center: 'center', right: 'right' }[align as 'left']
      );
    });

    it('keeps the quotation marks as the book has them', () => {
      expect(emit()).toContain('#set smartquote(enabled: false)');
    });

    it('has code in the font of the plan', () => {
      const raw = (font?: 'serifManuscript') =>
        rule('#show raw:', styles => {
          styles.marks.code = { font };
        });

      expect(raw()).toContain('font: fonts("Source Code Pro")');
      expect(raw('serifManuscript')).toContain('font: fonts("Courier Prime")');
    });
  });

  describe('the parts of a chapter', () => {
    it.each([
      ...[1, 2, 3, 4, 5, 6].map(level => `doc-heading-${level}`),
      'turned',
      'doc-aligned',
      'doc-blockquote',
      'doc-code-block',
      'doc-picture',
      'doc-rule',
      'empty-lines',
      'entry',
      'chapter-title',
      'chapter-start',
      'scene-break',
      'front-page',
      'frontmatter-title',
      'backmatter-title',
      'contents',
    ])('have the function %s, which the generators call', name => {
      expect(rule(`#let ${name}(`)).toBeDefined();
    });

    it('turn what is written the other way, with everything in it', () => {
      expect(rule('#let turned(')).toBe(
        '#let turned(dir, body) = {\n  set text(dir: dir)\n  body\n}'
      );
    });

    it('indent a first line only on the side where lines begin', () => {
      expect(rule('#let doc-aligned(')).toBe(
        '#let doc-aligned(side, begins: left, body) = align(side, ' +
          'par(justify: false, ..if side != begins { (first-line-indent: 0pt) }, body))'
      );
    });

    it('sets a heading in its style, with its margins', () => {
      const heading = rule(
        '#let doc-heading-2(',
        withNode('heading2', {
          text: { align: 'center', transform: 'uppercase', fontSize: 14 },
          box: { marginTop: 20, marginBottom: 6 },
        })
      );

      expect(heading).toContain('level: 3, body)');
      expect(heading).toContain('sticky: true');
      expect(heading).toContain('above: 20pt + 0.5em, below: 6pt + 0.5em');
      expect(heading).toContain('size: 14pt');
      expect(heading).toContain('set align(center)');
      expect(heading).toContain('upper(body)');
    });

    it('lets the side that the writer chose for a heading count', () => {
      expect(rule('#let doc-heading-6(')).toMatch(
        /\(side: none, level: 6, body\).*set par\(justify: false\) if side != none; set align\(side\) if side != none; body }, body\)\)$/
      );
    });

    it('sets the paragraphs of a quotation apart as those of the text', () => {
      const change: Change = styles => {
        styles.baseText.firstLineIndent = 1.5;
        styles.nodes.paragraph = { box: { marginBottom: 8 } };
        styles.nodes.blockquote = {
          text: { style: 'italic' },
          box: {
            marginTop: 10,
            marginBottom: 12,
            marginLeft: 24,
            marginRight: 18,
          },
        };
      };
      const quote = rule('#let doc-blockquote(', change);

      expect(quote).toContain('inset: (left: 24pt, right: 18pt)');
      expect(quote).toContain('above: 10pt + 0.5em, below: 12pt + 0.5em');
      expect(quote).toContain('style: "italic"');
      expect(quote).toContain('spacing: 0.5em + 8pt');
      expect(quote).toContain('amount: 1.5em');
      // Where the lines of a book begin on the right, its margins change sides.
      expect(rule('#let doc-blockquote(', change, 'rtl')).toContain(
        'inset: (right: 24pt, left: 18pt)'
      );
    });

    it('sets a block of code in its own box and letters', () => {
      const code = rule(
        '#let doc-code-block(',
        withNode('codeBlock', {
          text: { font: 'serifManuscript', fontSize: 9 },
          box: { background: '#eeeeee', paddingLeft: 5, paddingTop: 3 },
        })
      );

      expect(code).toContain('fill: rgb("#eeeeee"), inset: (x: 5pt, y: 3pt)');
      // Typst has letters of its own for code, unless a rule is made for it.
      expect(code).toContain(
        'show raw: set text(font: fonts("Courier Prime"), size: 9pt)'
      );
    });

    it('sets the points of a list apart, and the list from the text', () => {
      const change: Change = styles => {
        styles.nodes.bulletList = {
          box: { marginTop: 6, marginBottom: 7, marginLeft: 20 },
        };
        styles.nodes.orderedList = { box: { marginTop: 8, marginLeft: 30 } };
        styles.nodes.listItem = { box: { marginBottom: 3 } };
      };

      expect(rule('#set list(tight', change)).toBe(
        '#set list(tight: false, spacing: 3pt + 0.5em, indent: 20pt)'
      );
      expect(rule('#show list:', change)).toBe(
        '#show list: set block(above: 6pt + 0.5em, below: 7pt + 0.5em)'
      );
      expect(rule('#set enum(', change)).toContain('indent: 30pt');
      expect(rule('#show enum:', change)).toContain('above: 8pt + 0.5em');
    });

    it('marks the points of a list with signs that every font has', () => {
      expect(rule('#set list(marker')).toBe('#set list(marker: ([•], [–]))');
    });

    it('repeats the head of a table that runs over a page', () => {
      const table = rule('#let doc-table(');

      expect(table).toContain('above: 11pt + 0.5em, below: 11pt + 0.5em');
      expect(table).toContain('if repeats { (table.header(..head),) }');
    });

    it('does not repeat a head that may have no room on a page', () => {
      // What it has no room for would be missing from the book.
      const table = rule('#let doc-table(');

      expect(table).toContain('table(columns: (1fr,) * columns, ..head)');
      expect(table).toContain(
        'measure(width: size.width, narrow).height < size.height / 3'
      );
    });

    it('splits a word that is wider than its cell, which would run into the next', () => {
      expect(rule('#show table.cell:')).toBe(
        '#show table.cell: cell => layout(size => split-wide-words(size.width - 12pt, cell))'
      );

      const split = rule('#let split-wide-words(');
      expect(split).toContain('if needed <= room { return word }');
      expect(split).toContain('text(hyphenate: hyphen != "", word)');
      // One without syllables: a name, a code, a word of another language.
      expect(split).toContain('parts.join(hyphen + linebreak())');
    });

    it('changes no code or address by a hyphen', () => {
      expect(rule('#let split-wide-words(')).toContain(
        'if word.text.contains(code-signs()) { "" } else { "-" }'
      );
      expect(rule('#let code-signs()')).toContain(
        String.raw`regex("[\\d@/_]")`
      );
    });

    it('leaves Arabic words whole, whose letters are joined', () => {
      expect(rule('#let long-words(')).toContain(
        String.raw`"[^\\s\\p{Arabic}]{"`
      );
    });

    it('stretches no lines in the narrow cells of a table', () => {
      expect(emit()).toContain(
        '#show table: set par(justify: false, first-line-indent: 0pt)'
      );
    });

    it('keeps a picture within the page', () => {
      const picture = rule(
        '#let doc-picture(',
        withNode('image', { box: { marginTop: 9, marginBottom: 9 } })
      );

      expect(picture).toContain('fit: "contain"');
      expect(picture).toContain('above: 9pt + 0.5em, below: 9pt + 0.5em');
    });

    it('sets a scene break in its style', () => {
      const sceneBreak = rule('#let scene-break(', styles => {
        styles.structure.sceneBreak = {
          text: { align: 'center' },
          box: { marginTop: 15, marginBottom: 16 },
        };
      });

      expect(sceneBreak).toContain('above: 15pt + 0.5em, below: 16pt + 0.5em');
      expect(sceneBreak).toContain('set align(center); body');
    });
  });

  describe('the titles of chapters', () => {
    const chapter =
      (pageBreakBefore: boolean, columns: 1 | 2 = 1): Change =>
      styles => {
        styles.page.columns = columns;
        styles.structure.chapterTitle = {
          text: { align: 'center', transform: 'uppercase' },
          box: { marginTop: 48, marginBottom: 24 },
          pageBreakBefore,
        };
      };

    it('are headings of the file, listed in its contents', () => {
      for (const change of [chapter(true), chapter(false), chapter(true, 2)]) {
        expect(rule('#let chapter-title(', change)).toMatch(
          /titled\(1, body => { .*set align\(center\); upper\(body\) }, body, listed: true\)/
        );
      }
      expect(rule('#let titled(')).toContain(
        'heading(level: level, outlined: listed, bookmarked: listed, body)'
      );
    });

    it('open a page and keep their space above, which Typst would drop', () => {
      expect(rule('#let chapter-title(', chapter(true))).toMatch(
        /= {\n {2}pagebreak\(weak: true\)\n {2}v\(48pt\)\n {2}block\(width: 100%, sticky: true, above: 0pt, below: 24pt \+ 0.5em, /
      );
    });

    it('stay in the text where they open no page', () => {
      for (const columns of [1, 2] as const) {
        const title = rule('#let chapter-title(', chapter(false, columns));

        expect(title).toContain('= block(width: 100%, sticky: true, above: 48');
        expect(title).not.toContain('pagebreak(');
        expect(title).not.toContain('place(');
      }
    });

    it('span both columns of the page that they open', () => {
      expect(rule('#let chapter-title(', chapter(true, 2))).toContain(
        'place(top, float: true, scope: "parent", clearance: 24pt + 0.5em, block(width: 100%, inset: (top: 48pt), '
      );
    });

    it.each([
      [
        true,
        '#let chapter-start(name) = { pagebreak(weak: true); entry(name) }',
      ],
      [false, '#let chapter-start(name) = { entry(name) }'],
    ])(
      'can be missing: a chapter that opens a page (%s) still does, and is listed',
      (opensPage, expected) => {
        expect(rule('#let chapter-start(', chapter(opensPage))).toBe(expected);
        expect(rule('#let entry(')).toContain(
          'place(hide(heading(level: level, outlined: true, bookmarked: true, body)))'
        );
      }
    );
  });

  describe('the pages before and after the book', () => {
    const change: Change = styles => {
      styles.structure.frontmatter = {
        title: { align: 'center', fontSize: 18 },
        body: {},
        box: { marginTop: 40, marginBottom: 20 },
      };
      styles.structure.backmatter = {
        title: { align: 'right', fontSize: 16 },
        body: {},
        box: { marginTop: 30, marginBottom: 10 },
      };
      styles.structure.toc = {
        title: { align: 'center', fontSize: 22 },
        entry: {},
        indentPerLevel: 2,
      };
    };

    it.each([
      ['frontmatter-title', 'v(40pt)', 'below: 20pt + 0.5em', 'size: 18pt'],
      ['backmatter-title', 'v(30pt)', 'below: 10pt + 0.5em', 'size: 16pt'],
      // The contents stand among the pages before the book.
      ['contents-title', 'v(40pt)', 'below: 20pt + 0.5em', 'size: 22pt'],
    ])('have the style of %s', (name, ...expected) => {
      const title = rule(`#let ${name}(`, change);

      for (const part of expected) expect(title).toContain(part);
      expect(title).toContain('(body, listed: true)');
      expect(title).toMatch(/titled\(1, .* body, listed: listed\)\)\n}$/);
    });

    it('list the chapters on pages with a number', () => {
      const contents = rule('#let contents(', change);

      expect(contents).toContain('= front-page(numbered: true, {');
      expect(contents).toContain('contents-title(title, listed: false)');
      expect(contents).toContain(
        'outline(title: none, indent: 2em, depth: depth)'
      );
    });
  });

  describe('characters and places', () => {
    it('are listed below their folder in the contents', () => {
      expect(rule('#let wb-section-title(')).toMatch(
        /= block\(width: 100%, sticky: true, above: 28pt, below: 6pt, titled\(1, .*, listed: true\)\)$/
      );
      expect(rule('#let wb-entry-body(')).toMatch(
        /block\(width: 100%, sticky: true, below: 6pt, {\n {4}titled\(2, .*, title, listed: true\)/
      );
      expect(rule('#let wb-tab(')).toMatch(/titled\(3, .*, title\)\)\n/);
    });

    it('span both columns with the title of a folder that opens a page', () => {
      // A float is lifted to the top of its page, so a folder that comes after
      // a chapter's text must stay in it.
      const title = rule('#let wb-section-title(', withPage({ columns: 2 }));
      const [opening, flowing] = title.split(' } else { ');

      expect(opening).toMatch(
        /= if float { place\(top, float: true, scope: "parent", /
      );
      expect(flowing).toMatch(/^block\(width: 100%, sticky: true, /);
      expect(flowing).not.toContain('place(');
    });

    it('are not boxed in print', () => {
      const entry = rule('#let wb-entry(');

      expect(entry).toContain('(title, body, fill: none, bg-image: none) = {');
      // A panel (fill or image) is padded; a plain entry is not.
      expect(entry).toContain('fill: fill, inset: pad, radius: 4pt, entry)');
      expect(entry).toContain(
        '} else if fill != none { panel(fill) } else { entry })'
      );
      expect(entry).not.toContain('stroke:');
    });

    it('stand before their picture, under a light veil', () => {
      const entry = rule('#let wb-entry(');

      expect(entry).toContain(
        'place(image(bg-image, width: size.width, height: height, fit: "cover"))'
      );
      expect(entry).toContain('fill: white.transparentize(22%)');
    });

    it('have their picture on every page that they are too long for', () => {
      // A block that can't be split would cut them off.
      expect(rule('#let wb-entry(')).toMatch(
        /if height > size\.height {\n +panel\(tiling\(size: \(size\.width, size\.height\), veiled\(size\.height\)\)\)\n +} else {\n +block\(breakable: false/
      );
    });

    it.each([
      [0, '#aabbcc', null],
      [2, '#aabbcc', 'stroke: 3pt + rgb("#aabbcc")'],
      [0.25, '#aabbcc', 'stroke: 0.75pt + rgb("#aabbcc")'],
      [2, 'javascript:bad', 'stroke: 3pt + rgb("#111111")'],
    ])(
      'have a border of %s in %s as a line under the title',
      (borderWidth, color, expected) => {
        const title = rule('#let wb-entry-body(', styles => {
          Object.assign(styles.worldbuilding.entryBox, { borderWidth });
          Object.assign(styles.worldbuilding.entryTitle, { color });
        });

        expect(title.match(/stroke: .*?"\)/)?.[0] ?? null).toBe(expected);
      }
    );

    it('stand their fields on the twelve columns of the schema', () => {
      expect(rule('#let wb-fields(')).toContain('grid(columns: (1fr,) * 12, ');
    });

    it('keep a label with the first lines of its value, set in two styles', () => {
      const cell = rule('#let wb-cell(', styles => {
        styles.worldbuilding.fieldLabel = { transform: 'uppercase' };
        styles.worldbuilding.fieldValue = { style: 'italic' };
      });

      // A value that can't be split would run off the page.
      expect(cell).not.toContain('breakable: false');
      expect(cell).toMatch(
        /block\(width: 100%, sticky: true, .*upper\(label\) }\)\n.*style: "italic".*; value }\)/
      );
    });

    it('split the wide words of a narrow field when they are asked to', () => {
      const cell = rule('#let wb-cell(');

      expect(cell).toContain('#let wb-cell(label, value, split: false) = {');
      expect(cell).toContain(
        'layout(size => cell(split-wide-words(size.width, label), split-wide-words(size.width, value)))'
      );
    });
  });
});
