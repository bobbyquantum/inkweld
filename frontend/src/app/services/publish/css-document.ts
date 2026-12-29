/**
 * The rules for what stands in a document. The classes are those that
 * `html-document.ts` writes. A rule names a class and never a bare element: on
 * a website, the menu and the search have paragraphs, lists and links too.
 */
import {
  type DocNodeKey,
  type MarkKey,
  type TextStyle,
} from '@models/publish-style';

import {
  blockRules,
  cssRule,
  type CssTarget,
  frameDeclarations,
  marginDeclarations,
  markDeclarations,
  textDeclarations,
  titleDeclarations,
  turnedStart,
} from './css-style';
import { cssNumber } from './css-values';
import { INDENT_STEP_EM, MAX_HEADING, MAX_INDENT } from './document-layout';
import { type ResolvedNodeStyle } from './publish-style-resolver.service';

/** Where the rules find the styles of a plan. */
export interface DocumentStyles {
  node: (key: DocNodeKey) => ResolvedNodeStyle;
  mark: (key: MarkKey) => TextStyle;
}

const MARKS: readonly MarkKey[] = [
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'link',
  'subscript',
  'superscript',
];

/** What stands higher or lower than the text would push its line away. */
const RAISED: ReadonlySet<MarkKey> = new Set(['subscript', 'superscript']);

/** A length, in em, that no plan sets: it reads well in every size. */
const BLOCK_MARGIN = '1em';

export function documentRules(
  { node, mark }: DocumentStyles,
  target: CssTarget
): string[] {
  return [
    ...paragraphRules(node, target),
    ...headingRules(node, target),
    ...otherBlockRules(node, target),
    ...pictureRules(node('image'), target),
    ...tableRules(target),
    ...layoutRules(target),
    ...MARKS.map(key => markRule(key, mark(key), target)),
    ...highlightRules(target),
  ];
}

/**
 * The blue of a link is made for white paper. A reader of an e-book chooses the
 * paper, so there a link looks like the text around it, with a line under it.
 */
function markRule(key: MarkKey, style: TextStyle, target: CssTarget): string {
  const isPlainLink = key === 'link' && target.kind === 'ebook';
  return cssRule(
    `.ink-mark-${key}`,
    markDeclarations(
      isPlainLink ? { ...style, color: undefined } : style,
      target
    ),
    isPlainLink ? 'color: inherit;' : '',
    RAISED.has(key) ? 'line-height: 0;' : ''
  );
}

// ── Paragraphs and headings ──────────────────────────────────────────────

/**
 * The first line of a paragraph is moved in. In a quotation and in an item of a
 * list only that of a second paragraph is, as in the PDF: the first one stands
 * right behind the bullet.
 */
function paragraphRules(
  node: DocumentStyles['node'],
  target: CssTarget
): string[] {
  const style = node('paragraph');
  const { text } = style;
  const quoted = node('blockquote').text;
  const indent = indentOf(text);
  const quoteIndent =
    indentOf(quoted) || indentOf({ ...text, align: quoted.align });
  const paragraph = '.ink-doc-paragraph';
  const following = `${paragraph} + ${paragraph}`;
  const quote = '.ink-doc-blockquote';
  const item = '.ink-doc-list-item';
  return [
    ...blockRules(
      paragraph,
      textDeclarations({ ...text, firstLineIndent: indent }, target),
      style,
      target
    ),
    ...(indent || quoteIndent
      ? [
          cssRule(
            [quote, item, '.ink-doc-table'].map(at => `${at} ${paragraph}`),
            'text-indent: 0;'
          ),
          cssRule(`${quote} ${following}`, `text-indent: ${quoteIndent}em;`),
          cssRule(`${item} ${following}`, `text-indent: ${indent}em;`),
          // Each of them twice, or the two rules above would count more.
          cssRule(
            ['.ink-doc-pictures', '.ink-doc-align-center'].flatMap(only => [
              `${paragraph}${only}`,
              `${following}${only}`,
            ]),
            'text-indent: 0;'
          ),
        ]
      : []),
  ];
}

/** How far a first line is moved in. In the middle, it would be off it. */
function indentOf({ align, firstLineIndent }: TextStyle): number {
  return align === 'center' ? 0 : (cssNumber(firstLineIndent) ?? 0);
}

function headingRules(
  node: DocumentStyles['node'],
  target: CssTarget
): string[] {
  return Array.from({ length: MAX_HEADING }, (_, i) => {
    const style = node(`heading${i + 1}` as DocNodeKey);
    return blockRules(
      `.ink-doc-heading-${i + 1}`,
      titleDeclarations(style.text, target),
      style,
      target
    );
  }).flat();
}

// ── Other blocks ─────────────────────────────────────────────────────────

function otherBlockRules(
  node: DocumentStyles['node'],
  target: CssTarget
): string[] {
  const code = node('codeBlock');
  const isWeb = target.kind === 'web';
  // Its paragraphs have an indent of their own.
  const rulesOf = (key: DocNodeKey, selector: string) => {
    const style = node(key);
    const text = { ...style.text, firstLineIndent: 0 };
    return blockRules(selector, textDeclarations(text, target), style, target);
  };
  return [
    ...rulesOf('blockquote', '.ink-doc-blockquote'),
    // A size that is a part of the one around it would count twice.
    ...(isWeb
      ? []
      : ['.ink-doc-blockquote .ink-doc-blockquote { font-size: 1em; }']),
    ...blockRules(
      '.ink-doc-code-block',
      textDeclarations(code.text, target),
      code,
      target,
      isWeb
        ? 'white-space: pre; overflow-x: auto;'
        : 'white-space: pre-wrap; word-wrap: break-word; overflow-wrap: break-word;'
    ),
    '.ink-doc-code-block code { font-family: inherit; }',
    ...rulesOf('bulletList', '.ink-doc-bullet-list'),
    ...rulesOf('orderedList', '.ink-doc-ordered-list'),
    ...rulesOf('listItem', '.ink-doc-list-item'),
    cssRule(
      ['.ink-doc-horizontal-rule', '.ink-chapter-break'],
      'height: 0; border: 0; border-top: 1px solid #999999;',
      marginDeclarations(node('horizontalRule').box, target)
    ),
  ];
}

/**
 * Pictures that have a paragraph for themselves stand in the middle, apart from
 * the text, as in the PDF. One within a line of text is as near to it as a word.
 */
function pictureRules({ box }: ResolvedNodeStyle, target: CssTarget): string[] {
  const color = target.kind === 'web' ? 'color: #666666;' : '';
  return [
    cssRule(
      onEitherSide('.ink-doc-pictures', target),
      'text-align: center;',
      marginDeclarations(box, target)
    ),
    cssRule('.ink-doc-image', frameDeclarations(box, target)),
    cssRule(
      '.ink-doc-image-missing',
      'display: inline-block; padding: 0.2em 0.5em; border: 1px dashed #999999; font-size: 0.85em; text-indent: 0;',
      color
    ),
  ];
}

/**
 * Tables have no style in a plan. On a web page, one that is wider than the
 * page can be moved sideways in its box. An e-reader has no such thing: there,
 * long words are divided so that the columns can be narrower.
 */
function tableRules(target: CssTarget): string[] {
  const { kind, alignStart } = target;
  return [
    ...(kind === 'web'
      ? [
          `.ink-doc-table-box { margin: ${BLOCK_MARGIN} 0; overflow-x: auto; }`,
          `.ink-doc-table { width: 100%; border-collapse: collapse; ${alignStart} }`,
        ]
      : [
          `.ink-doc-table { width: 100%; margin: ${BLOCK_MARGIN} 0; border-collapse: collapse; ${alignStart} }`,
          '.ink-doc-table { -webkit-hyphens: auto; -epub-hyphens: auto; hyphens: auto; }',
        ]),
    '.ink-doc-table-cell, .ink-doc-table-header { padding: 0.35em 0.6em; border: 1px solid #999999; vertical-align: top; }',
    `.ink-doc-table-header { font-weight: bold; ${alignStart} }`,
    turnedStart(
      ['.ink-doc-table', '.ink-doc-table-cell', '.ink-doc-table-header'],
      target
    ),
    '.ink-doc-table .ink-doc-paragraph:last-child { margin-bottom: 0; }',
    '.ink-doc-table .ink-doc-pictures { margin-top: 0; margin-bottom: 0; }',
  ];
}

// ── What the writer has set with the toolbar ─────────────────────────────

/** These come after the rules of the blocks, which they change. */
function layoutRules(target: CssTarget): string[] {
  return [
    ...['left', 'center', 'right', 'justify'].map(side =>
      cssRule(
        onEitherSide(`.ink-doc-align-${side}`, target),
        `text-align: ${side};`
      )
    ),
    ...Array.from({ length: MAX_INDENT }, (_, i) => indentRule(i + 1, target)),
  ];
}

/**
 * The selector of a rule that changes a block, whichever way the block runs: the
 * rule for those that run the other way than the book counts more than a class.
 */
function onEitherSide(block: string, { exchanged }: CssTarget): string[] {
  return exchanged ? [block, `${block}[dir="${exchanged}"]`] : [block];
}

/** Moves a block in from the side on which its lines begin. */
function indentRule(
  level: number,
  { start, end, exchanged }: CssTarget
): string {
  const block = `.ink-doc-indent-${level}`;
  const indent = `${level * INDENT_STEP_EM}em`;
  const rule = `${block} { margin-${start}: ${indent}; }`;
  if (!exchanged) return rule;
  return `${rule}
${block}[dir="${exchanged}"] { margin-${start}: 0; margin-${end}: ${indent}; }`;
}

/**
 * What the writer has marked with a colour stays readable at night, when a
 * reading app writes light on dark.
 */
function highlightRules({ kind }: CssTarget): string[] {
  return kind === 'web'
    ? []
    : [
        '.ink-mark-highlight { color: #111111; }',
        '.ink-mark-color .ink-mark-highlight { color: inherit; }',
      ];
}
