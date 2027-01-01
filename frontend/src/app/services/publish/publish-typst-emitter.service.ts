import { inject, Injectable } from '@angular/core';
import { type PublishMetadata } from '@models/publish-plan';
import {
  type BoxStyle,
  DEFAULT_PAGE_STYLE,
  type DocNodeKey,
  type PageStyle,
  type PublishStyles,
  type TextStyle,
} from '@models/publish-style';
import { type TextDirection } from '@utils/text-direction';

import {
  PublishStyleResolverService,
  type ResolvedNodeStyle,
  type ResolvedPageStyle,
  type ResolvedWorldbuildingEntryStyle,
} from './publish-style-resolver.service';
import {
  leadingOf,
  numberOr,
  sideOf,
  typstColor,
  typstFont,
  typstLine,
  typstTextArgs,
  typstTextRules,
} from './typst-style';
import { typstString } from './typst-text';

/**
 * The size of a page. Typst knows some papers by name; the others are given by
 * their width and height.
 */
const PAGE_SIZES: Record<PageStyle['size'], string> = {
  'us-letter': 'paper: "us-letter"',
  'us-trade': 'width: 6in,\n  height: 9in',
  a4: 'paper: "a4"',
  a5: 'paper: "a5"',
  b5: 'paper: "iso-b5"',
  pocket: 'width: 4.25in,\n  height: 6.87in',
};

const NUMBERINGS: Record<PageStyle['pageNumbers'], string> = {
  none: 'none',
  numeric: '"1"',
  roman: '"i"',
};

const HEADING_LEVELS = [1, 2, 3, 4, 5, 6] as const;

/** A code sign is larger than a letter of the same size, so it is set smaller. */
const CODE_SIZE = '1.125em'; // of the 0.8em that Typst gives it

/**
 * Functions that look the same in every book.
 *
 * `titled` is a heading that `look` draws. It is a real one, so that a screen
 * reader can go from one to the next; `listed` names it in the contents page
 * and the bookmarks of the file. `entry` does only that: it prints nothing.
 */
const COMMON_FUNCTIONS = [
  `#let titled(level, look, body, listed: false) = {
  show heading: it => look(it.body)
  heading(level: level, outlined: listed, bookmarked: listed, body)
}`,
  `#let entry(body, level: 1) = place(hide(heading(level: level, outlined: true, bookmarked: true, body)))`,
  // A page that stands before the book: it has a single column, no header and,
  // unless asked for, no number.
  `#let front-page(numbered: false, body) = page(columns: 1, header: none, ..if not numbered { (footer: none) }, {
  set align(start)
  set par(justify: false, first-line-indent: 0pt)
  body
})`,
  // Text that is written the other way than what is around it.
  `#let turned(dir, body) = {
  set text(dir: dir)
  body
}`,
  // A line that the writer set to one side with the toolbar.
  `#let doc-aligned(side, begins: left, body) = align(side, par(justify: false, ..if side != begins { (first-line-indent: 0pt) }, body))`,
  // Empty lines that the writer left between two paragraphs.
  `#let empty-lines(count) = context v(count * (1em + par.leading) + par.spacing, weak: true)`,
];

/**
 * Writes what stands at the beginning of a book for Typst: the rules for its
 * pages and its text, and the functions that the generators call for
 * everything that has a style of its own (`chapter-title`, `doc-heading-1`,
 * `scene-break`, `wb-entry` and so on).
 *
 * A line is as high as its type is large, from 0.8 em above its foot to 0.2 em
 * below it, and a margin of a style is what stands between two blocks besides
 * the space between two lines. So the numbers of a plan mean the same here as
 * on a web page.
 */
@Injectable({ providedIn: 'root' })
export class PublishTypstEmitterService {
  private readonly resolver = inject(PublishStyleResolverService);

  /**
   * What the file says about the book. Typst divides words at the end of a line
   * by the rules of its language. By its direction it puts everything that has
   * a side on the right one: lines, lists, tables, the contents, the spine.
   */
  emitDocumentInfo(
    metadata: PublishMetadata,
    direction: TextDirection
  ): string {
    const { title, author, description, keywords, language } = metadata;
    const properties = [
      ...Object.entries({ title, author, description })
        .filter(([, value]) => isFilled(value))
        .map(([name, value]) => `${name}: ${typstString(String(value))}`),
      `keywords: ${typstList(Array.isArray(keywords) ? keywords : [])}`,
    ];
    return [
      `#set document(${properties.join(', ')})`,
      ...languageRules(language),
      `#set text(dir: ${direction})`,
      '',
    ].join('\n');
  }

  emitPreamble(styles: PublishStyles | undefined | null): string {
    const page = this.resolver.resolvePage(styles);
    const body = this.resolver.resolveNode(styles, 'paragraph');
    const chapter = this.resolver.resolveChapterTitle(styles);
    const front = this.resolver.resolveFrontmatter(styles);
    const back = this.resolver.resolveBackmatter(styles);
    const contents = this.resolver.resolveToc(styles);
    const sceneBreak = this.resolver.resolveSceneBreak(styles);
    const node = (key: DocNodeKey) => this.resolver.resolveNode(styles, key);
    const space = spaceBetween(body.text);
    const code = this.resolver.resolveMark(styles, 'code');

    return [
      ...pageRules(page, chapter.pageBreakBefore),
      ...bodyRules(body),
      `#show raw: set text(font: ${typstFont(code.font ?? 'mono')}, size: ${CODE_SIZE})`,
      ...listRules(node, space),
      ...tableRules(space),
      ...COMMON_FUNCTIONS,
      ...HEADING_LEVELS.map(level =>
        headingFunction(level, node(`heading${level}`), space)
      ),
      quoteFunction(node('blockquote'), body, space),
      codeBlockFunction(node('codeBlock'), space),
      pictureFunction(node('image').box, space),
      `#let doc-rule() = block(width: 100%, ${space.around(node('horizontalRule').box)}, line(length: 100%, stroke: 0.5pt + gray))`,
      ...chapterFunctions(chapter, page.columns === 2, space),
      `#let scene-break(body) = block(width: 100%, breakable: false, ${space.around(sceneBreak.box)}, { ${typstLine(sceneBreak.text, 'body')} })`,
      matterTitleFunction('frontmatter-title', front, space),
      matterTitleFunction('backmatter-title', back, space),
      matterTitleFunction(
        'contents-title',
        { ...contents, box: front.box },
        space
      ),
      `#let contents(title, depth: none) = front-page(numbered: true, {
  contents-title(title, listed: false)
  outline(title: none, indent: ${numberOr(contents.indentPerLevel, 1.5)}em, depth: depth)
})`,
      ...worldbuildingFunctions(
        this.resolver.resolveWorldbuildingEntry(styles, undefined),
        page.columns === 2
      ),
      '',
    ].join('\n\n');
  }
}

function isFilled(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/** A Typst list of words. The comma makes one of a single word. */
function typstList(words: readonly unknown[]): string {
  const items = words.filter(isFilled).map(word => `${typstString(word)},`);
  return `(${items.join(' ')})`;
}

/**
 * Only codes of two or three letters, and of two for the country: Typst stops
 * at any other.
 */
function languageRules(language: unknown): string[] {
  const [lang, ...rest] = isFilled(language)
    ? language.trim().split(/[-_]/)
    : [];
  if (!lang || !/^[a-z]{2,3}$/i.test(lang)) return [];
  const region = rest.find(part => /^[a-z]{2}$/i.test(part));
  return [
    `#set text(lang: "${lang.toLowerCase()}")`,
    ...(region ? [`#set text(region: "${region.toUpperCase()}")`] : []),
  ];
}

/** Writes the margins of blocks, in a book whose lines stand `leading` apart. */
interface Space {
  around(box: BoxStyle | undefined): string;
  below(box: BoxStyle | undefined): string;
}

function spaceBetween(body: TextStyle): Space {
  const leading = leadingOf(body);
  const margin = (value: unknown) => `${numberOr(value, 0)}pt + ${leading}`;
  return {
    around: box =>
      `above: ${margin(box?.marginTop)}, below: ${margin(box?.marginBottom)}`,
    below: box => margin(box?.marginBottom),
  };
}

function pageRules(
  page: ResolvedPageStyle,
  chaptersOpenPages: boolean
): string[] {
  const inches = (side: keyof typeof DEFAULT_PAGE_STYLE & `margin${string}`) =>
    `${numberOr(page[side], DEFAULT_PAGE_STYLE[side])}in`;
  const twoColumns = page.columns === 2;
  const top = inches('marginTop');
  const args = [
    PAGE_SIZES[page.size] ?? PAGE_SIZES['us-letter'],
    `margin: (top: ${top}, bottom: ${inches('marginBottom')}, inside: ${inches('marginInside')}, outside: ${inches('marginOutside')})`,
    `numbering: ${NUMBERINGS[page.pageNumbers] ?? NUMBERINGS.numeric}`,
    ...(page.runningHeader ? ['header: running-header'] : []),
    ...(twoColumns ? ['columns: 2'] : []),
  ].join(',\n  ');
  return [
    ...(page.runningHeader ? [runningHeader(top, chaptersOpenPages)] : []),
    `#set page(\n  ${args},\n)`,
    ...(twoColumns
      ? [`#set columns(gutter: ${numberOr(page.columnGap, 0.25)}in)`]
      : []),
  ];
}

/**
 * The title of the chapter that runs on over the top of a page. A page that a
 * chapter opens has none, and neither has one before the first chapter.
 */
function runningHeader(top: string, chaptersOpenPages: boolean): string {
  const isAtTop = chaptersOpenPages
    ? ''
    : ` and next.location().position().y < ${top} + 1em.to-absolute()`;
  return `#let running-header = context {
  let chapters = selector(heading.where(level: 1, outlined: true))
  let next = query(chapters.after(here())).at(0, default: none)
  let last = query(chapters.before(here())).at(-1, default: none)
  let opens = next != none and next.location().page() == here().page()${isAtTop}
  if last != none and not opens {
    set par(justify: false)
    align(center, text(size: 0.85em, style: "italic", last.body))
  }
}`;
}

function bodyRules({ text, box }: ResolvedNodeStyle): string[] {
  const side = sideOf(text);
  return [
    `#set text(top-edge: 0.8em, bottom-edge: -0.2em)`,
    ...typstTextRules(text, {
      // Of two margins that meet, only the larger one counts.
      gap: Math.max(
        numberOr(box?.marginTop, 0),
        numberOr(box?.marginBottom, 0)
      ),
      indent:
        side === 'center' || side === 'right'
          ? 0
          : numberOr(text.firstLineIndent, 0),
    }).map(rule => `#${rule}`),
    // The quotation marks of a text are curled before it gets here, in the
    // book's language, unless the writer wants them as typed.
    `#set smartquote(enabled: false)`,
  ];
}

function listRules(
  node: (key: DocNodeKey) => ResolvedNodeStyle,
  space: Space
): string[] {
  const between = space.below(node('listItem').box);
  const rules = (['bulletList', 'orderedList'] as const).flatMap(key => {
    const box = node(key).box;
    const name = key === 'bulletList' ? 'list' : 'enum';
    return [
      `#set ${name}(tight: false, spacing: ${between}, indent: ${numberOr(box?.marginLeft, 0)}pt)`,
      `#show ${name}: set block(${space.around(box)})`,
    ];
  });
  // Lists in lists take them in turns. Few fonts have what Typst would put there.
  return ['#set list(marker: ([•], [–]))', ...rules];
}

/**
 * A word that is wider than its column would be printed over the next one. It
 * is split like at the end of a line, or in equal parts when that isn't
 * enough. The space between two columns has room for the last letter or two,
 * but Typst's better way of breaking lines would put such a word beside the
 * one before it. Codes and addresses get no hyphens, which would change them.
 * Arabic letters are joined, so they are left alone.
 *
 * Only words that could be too wide are measured: W is the widest letter, and
 * those in a heading or in bold are not twice as wide as that of the text.
 * Typst refuses a book with a paragraph in which one rule applies more than 512
 * times, so this one takes a stretch of text as a whole and not each word.
 * Making a pattern takes a while. Typst makes the same one only once when a
 * function gives it.
 */
const SPLIT_WIDE_WORDS = String.raw`#let long-words(letters) = regex("[^\\s\\p{Arabic}]{" + str(letters) + ",}")

#let stretches() = regex("\\S(.*\\S)?")

#let code-signs() = regex("[\\d@/_]")

#let split-wide-word(room, word) = {
  let needed = measure(word).width
  if needed <= room { return word }
  let hyphen = if word.contains(code-signs()) { "" } else { "-" }
  let split = text(hyphenate: hyphen != "", word)
  if measure(width: room, split).width < room { return split }
  let letters = word.clusters()
  let parts = letters
  for count in range(calc.ceil(needed / calc.max(room, 1pt)), letters.len()) {
    parts = letters.chunks(calc.ceil(letters.len() / count)).map(part => part.join())
    if parts.all(part => measure(part + hyphen).width <= room) { break }
  }
  parts.join(hyphen + linebreak())
}

#let split-wide-words(width, body) = context {
  let room = width + 6pt
  let letters = calc.max(2, calc.floor(room / (2 * measure([W]).width)))
  set par(linebreaks: "simple")
  show stretches(): stretch => context {
    let words = stretch.text
    let end = 0
    for word in words.matches(long-words(letters)) {
      words.slice(end, word.start)
      split-wide-word(room, word.text)
      end = word.end
    }
    words.slice(end)
  }
  body
}`;

/**
 * The head of a table is kept with the row below it, and printed again on
 * every page that the table runs over. Typst never splits a head and drops
 * what the page has no room for, so one that may be higher than a third of a
 * page is printed like the other rows. No column gets narrower than an equal
 * share of the page, unless its cells need less.
 */
function tableRules(space: Space): string[] {
  return [
    `#set table(stroke: 0.5pt + gray, inset: 6pt)`,
    SPLIT_WIDE_WORDS,
    // A cell is too narrow to stretch its lines to the same width.
    `#show table: set par(justify: false, first-line-indent: 0pt)`,
    `#show table.cell: cell => layout(size => split-wide-words(size.width - 12pt, cell))`,
    `#let doc-table(columns, head: (), ..cells) = block(width: 100%, ${space.around({ marginTop: 11, marginBottom: 11 })}, layout(size => {
  let narrow = table(columns: (1fr,) * columns, ..head)
  let repeats = head.len() > 0 and measure(width: size.width, narrow).height < size.height / 3
  table(columns: columns, ..if repeats { (table.header(..head),) } else { head }, ..cells)
}))`,
  ];
}

function headingFunction(
  level: number,
  { text, box }: ResolvedNodeStyle,
  space: Space
): string {
  const look = typstLine(text, 'body', [
    'set par(justify: false) if side != none',
    'set align(side) if side != none',
  ]);
  return `#let doc-heading-${level}(side: none, level: ${Math.min(level + 1, 6)}, body) = block(width: 100%, sticky: true, ${space.around(box)}, titled(level, body => { ${look} }, body))`;
}

/**
 * The paragraphs in a quotation are set off from each other as in the text. Its
 * lines begin on the right in a book or a chapter that runs that way, and the
 * two sides of its box go with them.
 */
function quoteFunction(
  { text, box }: ResolvedNodeStyle,
  body: ResolvedNodeStyle,
  space: Space
): string {
  const rules = typstTextRules(text, {
    gap: Math.max(
      numberOr(body.box?.marginTop, 0),
      numberOr(body.box?.marginBottom, 0)
    ),
    indent:
      numberOr(text.firstLineIndent, 0) ||
      numberOr(body.text.firstLineIndent, 0),
  });
  const [start, end] = [box?.marginLeft, box?.marginRight].map(
    side => `${numberOr(side, 0)}pt`
  );
  const inset = `if begins == left { (left: ${start}, right: ${end}) } else { (right: ${start}, left: ${end}) }`;
  return `#let doc-blockquote(begins: left, body) = block(width: 100%, inset: ${inset}, ${space.around(box)}, { ${rules.join('; ')}; body })`;
}

function codeBlockFunction(
  { text, box }: ResolvedNodeStyle,
  space: Space
): string {
  const letters = typstTextArgs({ font: text.font, fontSize: text.fontSize });
  const args = [
    'width: 100%',
    `fill: ${typstColor(box?.background ?? '#f5f5f5')}`,
    `inset: (x: ${numberOr(box?.paddingLeft, 12)}pt, y: ${numberOr(box?.paddingTop, 8)}pt)`,
    `radius: ${numberOr(box?.borderRadius, 4)}pt`,
    space.around(box),
  ].join(', ');
  return `#let doc-code-block(body) = block(${args}, { ${typstTextRules(text).join('; ')}; show raw: set text(${letters}); raw(body) })`;
}

/**
 * A picture is never wider than `most` of the text around it. Without `contain`,
 * Typst crops one that is taller than the page.
 */
function pictureFunction(box: BoxStyle | undefined, space: Space): string {
  return `#let doc-picture(path, width: none, most: 100%, side: center, alt: none, caption: none) = align(side, block(${space.around(box)}, breakable: false, layout(size => {
  let room = most * size.width
  image(path, width: if width == none { room } else { calc.min(width, room) }, fit: "contain", alt: alt)
  if caption != none { block(above: 4pt, text(size: 0.85em, style: "italic", caption)) }
})))`;
}

interface TitleStyle {
  text: TextStyle;
  box: BoxStyle;
}

/**
 * The title of a chapter. Where it opens a page, the style's space above it is
 * kept, and in a book with two columns it spans both: as a float, which would
 * jump to the top of the page anywhere else, over the end of the chapter before.
 *
 * `chapter-start` opens a chapter that brings its own title, or none.
 */
function chapterFunctions(
  { text, box, pageBreakBefore }: TitleStyle & { pageBreakBefore: boolean },
  twoColumns: boolean,
  space: Space
): string[] {
  const above = `${numberOr(box.marginTop, 0)}pt`;
  const title = `titled(1, body => { ${typstLine(text, 'body')} }, body, listed: true)`;
  const start = `#let chapter-start(name) = {${pageBreakBefore ? ' pagebreak(weak: true);' : ''} entry(name) }`;
  if (!pageBreakBefore) {
    return [
      `#let chapter-title(body) = block(width: 100%, sticky: true, ${space.around(box)}, ${title})`,
      start,
    ];
  }
  return [
    twoColumns
      ? `#let chapter-title(body) = {
  pagebreak(weak: true)
  place(top, float: true, scope: "parent", clearance: ${space.below(box)}, block(width: 100%, inset: (top: ${above}), ${title}))
}`
      : `#let chapter-title(body) = {
  pagebreak(weak: true)
  ${openingBlock(above, space.below(box), title)}
}`,
    start,
  ];
}

/** A block at the top of a page, where Typst drops the space `above` a block. */
function openingBlock(above: string, below: string, content: string): string {
  return `v(${above})
  block(width: 100%, sticky: true, above: 0pt, below: ${below}, ${content})`;
}

/** The title of a page such as a foreword, which begins a page of its own. */
function matterTitleFunction(
  name: string,
  { title, box }: { title: TextStyle; box: BoxStyle },
  space: Space
): string {
  const above = `${numberOr(box.marginTop, 0)}pt`;
  const look = `titled(1, body => { ${typstLine(title, 'body')} }, body, listed: listed)`;
  return `#let ${name}(body, listed: true) = {
  ${openingBlock(above, space.below(box), look)}
}`;
}

/**
 * The entries of characters, places and so on. They are not boxed in print: a
 * border, an inset and margins cost a lot of page for little. The border of
 * the style is drawn as a rule under the title instead, which also separates
 * the entries.
 */
function worldbuildingFunctions(
  style: ResolvedWorldbuildingEntryStyle,
  twoColumns: boolean
): string[] {
  const { entryBox: box } = style;
  const radius = `${numberOr(box.borderRadius, 4)}pt`;
  const border = numberOr(box.borderWidth, 0);
  const rule =
    border > 0
      ? `\n    block(above: 2pt, line(length: 100%, stroke: ${Math.max(0.75, border * 1.5)}pt + ${typstColor(style.entryTitle.color ?? '#333333')}))`
      : '';
  const sectionTitle = `titled(1, body => { ${typstLine(style.sectionTitle, 'body')} }, body, listed: true)`;
  const flowing = `block(width: 100%, sticky: true, above: 28pt, below: 6pt, ${sectionTitle})`;

  return [
    // Right after a page break, a title in two columns spans both, as a float.
    twoColumns
      ? `#let wb-section-title(body, float: false) = if float { place(top, float: true, scope: "parent", clearance: 12pt, block(width: 100%, ${sectionTitle})) } else { ${flowing} }`
      : `#let wb-section-title(body, float: false) = ${flowing}`,
    // The title is never left alone at the foot of a page.
    `#let wb-entry-body(title, body) = {
  block(width: 100%, sticky: true, below: 6pt, {
    titled(2, body => { ${typstLine(style.entryTitle, 'body')} }, title, listed: true)${rule}
  })
  body
}`,
    // An entry with an authored background becomes a padded panel so its
    // text does not run to the edge: a colour or gradient fill, or an
    // image cover-fitted behind it under a light veil (as the editor does)
    // so the text stays readable. An image panel is measured to size the
    // image, so it is kept on one page. One that is too long for that has
    // the image, as high as a page, behind its part of each page.
    `#let wb-entry(title, body, fill: none, bg-image: none) = {
  let entry = wb-entry-body(title, body)
  let pad = (x: ${numberOr(box.paddingLeft, 12)}pt, y: ${numberOr(box.paddingTop, 8)}pt)
  let panel(fill) = block(width: 100%, fill: fill, inset: pad, radius: ${radius}, entry)
  block(width: 100%, above: ${numberOr(box.marginTop, 12) + 6}pt, below: ${numberOr(box.marginBottom, 12)}pt, if bg-image != none {
    layout(size => {
      let inner = block(width: size.width, inset: pad, entry)
      let height = measure(inner).height
      let veiled(height) = {
        place(image(bg-image, width: size.width, height: height, fit: "cover"))
        place(rect(width: size.width, height: height, fill: white.transparentize(22%)))
      }
      if height > size.height {
        panel(tiling(size: (size.width, size.height), veiled(size.height)))
      } else {
        block(breakable: false, radius: ${radius}, clip: true, veiled(height) + inner)
      }
    })
  } else if fill != none { panel(fill) } else { entry })
}`,
    `#let wb-tab(title, body) = {
  block(width: 100%, sticky: true, above: 8pt, below: 4pt, titled(3, body => { ${typstLine(style.tabHeading, 'body')} }, title))
  body
}`,
    // The fields stand on the 12 columns of the schema's layout: each cell
    // holds a field's label above its value and spans the field's columns.
    `#let wb-fields(..cells) = grid(columns: (1fr,) * 12, column-gutter: 8pt, row-gutter: 7pt, ..cells)`,
    // A long value may run over to the next page. Its label stays with the
    // first lines. Looking for words that are too wide for the cell takes
    // time, so it is done on request.
    `#let wb-cell(label, value, split: false) = {
  let cell(label, value) = {
    block(width: 100%, sticky: true, below: 2pt, { ${typstLine(style.fieldLabel, 'label')} })
    block(width: 100%, { ${typstTextRules(style.fieldValue, { gap: 3 }).join('; ')}; value })
  }
  if split {
    layout(size => cell(split-wide-words(size.width, label), split-wide-words(size.width, value)))
  } else { cell(label, value) }
}`,
  ];
}
