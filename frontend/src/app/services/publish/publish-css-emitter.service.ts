import { inject, Injectable } from '@angular/core';
import {
  type DocNodeKey,
  type FontStyle,
  type MarkKey,
  PUBLISH_FONT_TOKENS,
  type PublishStyles,
  type TextAlign,
  type TextDecoration,
  type TextStyle,
  type TextTransform,
} from '@models/publish-style';
import { type TextDirection } from '@utils/text-direction';

import {
  PublishStyleResolverService,
  type ResolvedNodeStyle,
} from './publish-style-resolver.service';

/** Document node keys we emit dedicated rules for. */
const NODE_KEYS: DocNodeKey[] = [
  'paragraph',
  'heading1',
  'heading2',
  'heading3',
  'heading4',
  'heading5',
  'heading6',
  'blockquote',
  'codeBlock',
  'bulletList',
  'orderedList',
  'listItem',
  'horizontalRule',
  'image',
  'figure',
  'caption',
];

const NODE_TAGS: Record<DocNodeKey, string> = {
  paragraph: 'p',
  heading1: 'h1',
  heading2: 'h2',
  heading3: 'h3',
  heading4: 'h4',
  heading5: 'h5',
  heading6: 'h6',
  blockquote: 'blockquote',
  codeBlock: 'pre',
  bulletList: 'ul',
  orderedList: 'ol',
  listItem: 'li',
  horizontalRule: 'hr',
  image: 'img',
  figure: 'figure',
  caption: 'figcaption',
};

const MARK_KEYS: MarkKey[] = [
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'link',
  'subscript',
  'superscript',
];

const MARK_TAGS: Record<MarkKey, string> = {
  bold: 'strong',
  italic: 'em',
  underline: 'u',
  strike: 's',
  code: 'code',
  link: 'a',
  subscript: 'sub',
  superscript: 'sup',
  comment: 'span',
};

/** What a stylesheet is written for. */
interface Target {
  epub: boolean;
  /** Names of the sides on which a line begins and ends, as in `margin-…`. */
  start: string;
  end: string;
  /** Sets lines on the side where they begin. */
  alignStart: string;
  /** The direction of blocks for which `start` and `end` are the wrong way. */
  exchanged?: TextDirection;
}

/** Browsers know where the lines of a text begin and end. */
const WEB_PAGE: Target = {
  epub: false,
  start: 'inline-start',
  end: 'inline-end',
  alignStart: 'text-align: start;',
};

/**
 * Older e-readers only know left and right. Where a newer one turns a chapter
 * of the other direction, `start` is right for its headings too.
 */
function ebook(direction: TextDirection): Target {
  const rtl = direction === 'rtl';
  const start = rtl ? 'right' : 'left';
  return {
    epub: true,
    start,
    end: rtl ? 'left' : 'right',
    alignStart: `text-align: ${start}; text-align: start;`,
    exchanged: rtl ? 'ltr' : 'rtl',
  };
}

/**
 * Emits format-specific CSS for a {@link PublishStyles} tree. What the styles
 * call the left side is the one where a line begins: in a book that is written
 * from right to left, that is the right one.
 *
 * - {@link emitHtmlStylesheet} produces a full document stylesheet for the
 *   single-file HTML output; uses class selectors (`.ink-doc-paragraph`,
 *   `.ink-mark-bold`, `.ink-wb-entry`) so HTML output is self-contained and
 *   readable.
 * - {@link emitEpubStylesheet} produces a conservative subset that EPUB
 *   readers reliably honor (no flexbox, no CSS variables, no @page where it
 *   would cause issues with poor renderers).
 */
@Injectable({ providedIn: 'root' })
export class PublishCssEmitterService {
  private readonly resolver = inject(PublishStyleResolverService);

  emitHtmlStylesheet(styles: PublishStyles | undefined | null): string {
    return [
      this.baseHtmlReset(),
      this.bodyRule(styles, WEB_PAGE),
      this.nodeRules(styles, WEB_PAGE),
      this.markRules(styles, WEB_PAGE),
      this.structureRules(styles, WEB_PAGE),
      this.worldbuildingRules(styles, WEB_PAGE),
      this.columnRules(styles),
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  emitEpubStylesheet(
    styles: PublishStyles | undefined | null,
    direction: TextDirection
  ): string {
    const target = ebook(direction);
    return [
      this.bodyRule(styles, target),
      this.nodeRules(styles, target),
      this.markRules(styles, target),
      this.structureRules(styles, target),
      this.worldbuildingRules(styles, target),
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  /**
   * Two-column layout for the single-file HTML output. Only emitted when the
   * page style asks for two columns, so single-column documents keep their
   * exact stylesheet. It targets `.ink-columns`, the wrapper the HTML
   * generator puts around the content; the multi-page site and the EPUB never
   * add that class, so they ignore the setting. Title page, contents,
   * chapter and section titles span both columns; worldbuilding entries and
   * figures are not split between columns; below 700px it is one column.
   */
  private columnRules(styles: PublishStyles | undefined | null): string {
    const page = this.resolver.resolvePage(styles);
    if (page.columns !== 2) return '';
    return [
      `.ink-columns { column-count: 2; column-gap: ${page.columnGap}in; }`,
      '.ink-columns .title-page, .ink-columns .copyright, .ink-columns .dedication, .ink-columns .ink-toc, .ink-columns .ink-chapter-title, .ink-columns .ink-wb-section-title, .ink-columns .ink-page-break, .ink-columns .ink-chapter-break { column-span: all; }',
      '.ink-columns .ink-wb-entry, .ink-columns figure, .ink-columns .ink-doc-table, .ink-columns .ink-doc-code-block { break-inside: avoid; }',
      '.ink-columns .ink-wb-field { grid-column: span 12 !important; }',
      '@media (max-width: 700px) { .ink-columns { column-count: 1; column-gap: normal; } }',
    ].join('\n');
  }

  private baseHtmlReset(): string {
    // A published page is designed light: say so, and paint the page, so a
    // reader's dark mode cannot leave dark text on a dark canvas.
    return `*,*::before,*::after { box-sizing: border-box; }
:root { color-scheme: light; }
html { background: #ffffff; }
html, body { margin: 0; padding: 0; }
body { overflow-x: clip; }
img { max-width: 100%; height: auto; }
.cover-page { width: 100vw; margin-left: calc(50% - 50vw); margin-right: calc(50% - 50vw); break-after: page; text-indent: 0; }
.cover-page .cover-image-full { display: block; width: 100%; max-width: none; height: 100vh; object-fit: cover; }`;
  }

  private bodyRule(
    styles: PublishStyles | undefined | null,
    { epub }: Target
  ): string {
    const base = this.resolver.resolveNode(styles, 'paragraph');
    const baseText = this.resolver.resolveChapterTitle(styles).text; // share font token
    const fontStack = fontFamilyForToken(baseText.font);
    const indent = epub
      ? ''
      : '  max-width: 800px;\n  margin: 0 auto;\n  padding: 2rem;\n';
    return `body {
  font-family: ${fontStack};
  font-size: ${cssNumber(base.text.fontSize) ?? 11}pt;
  line-height: ${cssNumber(base.text.lineHeight) ?? 1.45};
  color: ${cssColor(base.text.color) ?? '#111'};
${indent}}`;
  }

  private nodeRules(
    styles: PublishStyles | undefined | null,
    target: Target
  ): string {
    return NODE_KEYS.map(k => this.nodeRule(styles, k, target))
      .filter(Boolean)
      .join('\n');
  }

  private nodeRule(
    styles: PublishStyles | undefined | null,
    key: DocNodeKey,
    target: Target
  ): string {
    const resolved = this.resolver.resolveNode(styles, key);
    const decls = textStyleDecls(resolved.text, target)
      .concat(boxStyleDecls(resolved.box ?? {}, target))
      .filter(Boolean);
    if (decls.length === 0) return '';
    const selectors = [NODE_TAGS[key], `.ink-doc-${kebab(key)}`];
    return [
      `${selectors.join(', ')} { ${decls.join(' ')} }`,
      ...exchangedSides(selectors, resolved.box, target),
    ].join('\n');
  }

  private markRules(
    styles: PublishStyles | undefined | null,
    target: Target
  ): string {
    return MARK_KEYS.map(m => {
      const ts = this.resolver.resolveMark(styles, m);
      const decls = textStyleDecls(ts, target);
      const selector = `${MARK_TAGS[m]}, .ink-mark-${kebab(m)}`;
      if (decls.length === 0) return '';
      return `${selector} { ${decls.join(' ')} }`;
    })
      .filter(Boolean)
      .join('\n');
  }

  private structureRules(
    styles: PublishStyles | undefined | null,
    target: Target
  ): string {
    const { start, alignStart } = target;
    const ch = this.resolver.resolveChapterTitle(styles);
    const sb = this.resolver.resolveSceneBreak(styles);
    const toc = this.resolver.resolveToc(styles);
    const fm = this.resolver.resolveFrontmatter(styles);
    const bm = this.resolver.resolveBackmatter(styles);

    const rules: string[] = [
      `.ink-chapter-title { ${textStyleDecls(ch.text, target)
        .concat(boxStyleDecls(ch.box, target))
        .concat(ch.pageBreakBefore ? ['page-break-before: always;'] : [])
        .join(' ')} }`,
      `.ink-chapter-number { ${textStyleDecls(ch.numberPrefix, target).join(' ')} display: block; }`,
      `.ink-scene-break { ${textStyleDecls(sb.text, target)
        .concat(boxStyleDecls(sb.box, target))
        .join(' ')} }`,
      `.ink-toc-title { ${textStyleDecls(toc.title, target).join(' ')} }`,
      `.ink-toc-entry { ${textStyleDecls(toc.entry, target).join(' ')} }`,
      `.ink-toc-entry[data-level="2"] { padding-${start}: ${toc.indentPerLevel}em; }`,
      `.ink-toc-entry[data-level="3"] { padding-${start}: ${toc.indentPerLevel * 2}em; }`,
      `.ink-frontmatter-title { ${textStyleDecls(fm.title, target).join(' ')} }`,
      `.ink-frontmatter { ${textStyleDecls(fm.body, target)
        .concat(boxStyleDecls(fm.box, target))
        .join(' ')} }`,
      `.ink-backmatter-title { ${textStyleDecls(bm.title, target).join(' ')} }`,
      `.ink-backmatter { ${textStyleDecls(bm.body, target)
        .concat(boxStyleDecls(bm.box, target))
        .join(' ')} }`,
      '.ink-page-break { page-break-after: always; }',
      // Tables are not yet part of the user-configurable publish styles,
      // so they get a neutral built-in treatment that reads correctly in
      // both HTML output and e-readers.
      '.ink-doc-table { border-collapse: collapse; width: 100%; margin: 1em 0; }',
      '.ink-doc-table-cell, .ink-doc-table-header { border: 1px solid #999; padding: 0.35em 0.6em; vertical-align: top; }',
      `.ink-doc-table-header { font-weight: bold; ${alignStart} }`,
      '.ink-doc-align-left { text-align: left; }',
      '.ink-doc-align-center { text-align: center; }',
      '.ink-doc-align-right { text-align: right; }',
      ...Array.from({ length: 8 }, (_, i) => indentRule(i + 1, target)),
      '.ink-doc-code-block { overflow-x: auto; white-space: pre; }',
      '.ink-doc-code-block code { font-family: inherit; }',
      '.ink-doc-image-missing { display: inline-block; padding: 0.2em 0.5em; border: 1px dashed #999; color: #666; font-size: 0.85em; }',
      '.ink-backmatter-title { margin-top: 2em; }',
    ];
    return rules.join('\n');
  }

  private worldbuildingRules(
    styles: PublishStyles | undefined | null,
    target: Target
  ): string {
    const { epub, start, end, alignStart } = target;
    const wb = this.resolver.resolveWorldbuildingEntry(styles, undefined);
    // EPUB readers draw their own rounded corners
    const bgRadius = epub
      ? ''
      : `border-radius: ${wb.entryBox.borderRadius ?? 4}pt; `;
    const rules: string[] = [
      `.ink-wb-section-title { ${textStyleDecls(
        textStyleFromWorldbuildingSection(styles),
        target
      ).join(' ')} }`,
      // Entries are not boxed: the border draws a rule under the title,
      // which also separates entries. Only an entry with an authored
      // background becomes a padded panel (see .ink-wb-has-bg).
      `.ink-wb-entry { margin-top: ${(wb.entryBox.marginTop ?? 12) + 6}pt; margin-bottom: ${wb.entryBox.marginBottom ?? 12}pt; }`,
      ...(wb.entryBox.borderWidth
        ? [
            `.ink-wb-entry-header { border-bottom: ${Math.max(0.75, wb.entryBox.borderWidth * 1.5)}pt solid ${safeCssColor(wb.entryTitle.color) ?? '#333333'}; padding-bottom: 0.15em; margin-bottom: 0.6em; }`,
          ]
        : []),
      `.ink-wb-entry-title { ${textStyleDecls(wb.entryTitle, target).join(' ')} }`,
      `.ink-wb-tab-heading { ${textStyleDecls(wb.tabHeading, target).join(' ')} }`,
      `.ink-wb-field-label { ${textStyleDecls(wb.fieldLabel, target).join(' ')} display: inline-block; min-width: 8em; margin-${end}: 0.5em; }`,
      `.ink-wb-field-value { ${textStyleDecls(wb.fieldValue, target).join(' ')} }`,
      // Entry chrome: header row, schema badge, icons (hidden until the
      // icon font is confirmed loaded), authored backgrounds, field grid.
      '.ink-wb-entry-header { display: flex; align-items: baseline; gap: 0.5em; flex-wrap: wrap; }',
      '.ink-wb-entry-header .ink-wb-entry-title { margin: 0; }',
      '.ink-wb-entry-schema { font-size: 0.75em; letter-spacing: 0.04em; text-transform: uppercase; color: #666; border: 1px solid #ccc; border-radius: 999px; padding: 0.1em 0.6em; }',
      `.ink-wb-icon { display: inline-block; width: 1.25em; height: 1.25em; vertical-align: -0.25em; margin-${end}: 0.35em; }`,
      '.ink-wb-icon svg { display: block; width: 100%; height: 100%; fill: currentColor; }',
      '.ink-wb-entry-image { display: block; max-height: 420px; object-fit: cover; border-radius: 4px; margin: 0.75em 0; }',
      // Image beside the description, or centred on its own.
      '.ink-wb-entry-intro { display: flex; align-items: center; gap: 1em; margin: 0.25em 0 0.75em; }',
      '.ink-wb-entry-intro .ink-wb-entry-image { width: 34%; max-width: 280px; aspect-ratio: 1; margin: 0; flex: none; }',
      '.ink-wb-entry-intro .ink-wb-entry-description { flex: 1; margin: 0; font-style: italic; }',
      // Entry text is set flush and ragged, not like body paragraphs.
      `.ink-wb-entry-description, .ink-wb-long p, .ink-wb-long li { text-indent: 0; ${alignStart} }`,
      '.ink-wb-entry-intro-image-only { justify-content: center; }',
      '.ink-wb-entry-intro-image-only .ink-wb-entry-image { width: 45%; }',
      '@media (max-width: 600px) { .ink-wb-entry-intro { flex-direction: column; align-items: flex-start; } .ink-wb-entry-intro .ink-wb-entry-image { width: 100%; max-width: none; } }',
      `.ink-wb-has-bg { background: var(--ink-wb-bg); background-size: cover; background-position: center; padding: ${wb.entryBox.paddingTop ?? 8}pt ${wb.entryBox.paddingLeft ?? 12}pt; ${bgRadius}overflow: hidden; }`,
      // Over an image, a light veil keeps the text readable (as the PDF does).
      '.ink-wb-has-bg-image { box-shadow: inset 0 0 0 100vmax rgba(255, 255, 255, 0.78); }',
      '.ink-wb-tab { margin-top: 0.75em; }',
      '.ink-wb-canvas { display: block; max-width: 100%; height: auto; margin: 0.5em auto; }',
      '.ink-wb-fields { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 0.5em 1.25em; margin: 0; }',
      '.ink-wb-field { grid-column: span 12; min-width: 0; }',
      '.ink-wb-field .ink-wb-field-label { display: block; min-width: 0; margin: 0; }',
      '.ink-wb-field .ink-wb-field-value { margin: 0.15em 0 0; overflow-wrap: anywhere; }',
      '.ink-wb-field-type-textarea .ink-wb-field-value { white-space: pre-line; }',
      // Long text split into paragraphs, bullets and stat-block entries.
      '.ink-wb-field-type-textarea .ink-wb-field-value .ink-wb-long { white-space: normal; }',
      '.ink-wb-long p { margin: 0 0 0.45em; text-indent: 0; }',
      `.ink-wb-long ul { margin: 0.2em 0 0.45em; padding-${start}: 1.2em; }`,
      // A field that starts a new row to keep a run of fields together.
      // Two classes so the span rules' grid-column shorthand cannot reset it.
      '.ink-wb-field.ink-wb-row-start { grid-column-start: 1; }',
      ...Array.from(
        { length: 12 },
        (_, i) => `.ink-wb-span-${i + 1} { grid-column: span ${i + 1}; }`
      ),
      '@media (max-width: 600px) { .ink-wb-field { grid-column: span 12 !important; } }',
      // Layout-specific tweaks
      `.ink-wb-entry.ink-wb-layout-compact { border-width: 0; padding: 4pt 0; }`,
      `.ink-wb-entry.ink-wb-layout-detail { border-width: 0; padding: 16pt 0; }`,
      `.ink-wb-entry.ink-wb-layout-appendix { border-width: 0; padding: 4pt 0; page-break-inside: avoid; }`,
    ];
    return rules.join('\n');
  }
}

function textStyleFromWorldbuildingSection(
  styles: PublishStyles | undefined | null
): TextStyle {
  return styles?.worldbuilding?.sectionTitle ?? {};
}

/** Moves a block in from the side on which its lines begin. */
function indentRule(level: number, { start, end, exchanged }: Target): string {
  const block = `.ink-doc-indent-${level}`;
  const indent = `${level * 2}em`;
  const rule = `${block} { margin-${start}: ${indent}; }`;
  if (!exchanged) return rule;
  return `${rule}
${block}[dir="${exchanged}"] { margin-${start}: 0; margin-${end}: ${indent}; }`;
}

/**
 * The sides of blocks that run the other way than the book, as in a list whose
 * marks stand on the right. Every such block says so itself, and not only what
 * it stands in: there it may be the one that turns back.
 */
function exchangedSides(
  selectors: readonly string[],
  box: ResolvedNodeStyle['box'],
  { start, end, exchanged }: Target
): string[] {
  const sides = [
    ['margin', box?.marginLeft, box?.marginRight] as const,
    ['padding', box?.paddingLeft, box?.paddingRight] as const,
  ]
    .map(([name, left, right]) => ({
      name,
      left: cssNumber(left) ?? 0,
      right: cssNumber(right) ?? 0,
    }))
    .filter(({ left, right }) => left !== right)
    .map(
      ({ name, left, right }) =>
        `${name}-${start}: ${right}pt; ${name}-${end}: ${left}pt;`
    );
  if (!exchanged || sides.length === 0) return [];
  const turned = selectors.map(selector => `${selector}[dir="${exchanged}"]`);
  return [`${turned.join(', ')} { ${sides.join(' ')} }`];
}

/** Produces CSS declarations for a TextStyle. Skips undefined fields. */
function textStyleDecls(s: TextStyle, { alignStart }: Target): string[] {
  const out: string[] = [];
  const fontSize = cssNumber(s.fontSize);
  const lineHeight = cssNumber(s.lineHeight);
  const letterSpacing = cssNumber(s.letterSpacing);
  const indent = cssNumber(s.firstLineIndent);
  const fontStyle = oneOf(s.style, FONT_STYLES);
  const align = oneOf(s.align, TEXT_ALIGNS);
  const transform = oneOf(s.transform, TEXT_TRANSFORMS);
  const decoration = oneOf(s.decoration, TEXT_DECORATIONS);
  const color = cssColor(s.color);
  if (s.font) out.push(`font-family: ${fontFamilyForToken(s.font)};`);
  if (fontSize !== undefined) out.push(`font-size: ${fontSize}pt;`);
  if (s.weight) out.push(`font-weight: ${cssWeight(s.weight)};`);
  if (fontStyle) out.push(`font-style: ${fontStyle};`);
  if (lineHeight !== undefined) out.push(`line-height: ${lineHeight};`);
  if (letterSpacing !== undefined)
    out.push(`letter-spacing: ${letterSpacing}em;`);
  if (align) {
    out.push(align === 'left' ? alignStart : `text-align: ${align};`);
  }
  if (transform) out.push(`text-transform: ${transform};`);
  if (decoration) out.push(`text-decoration: ${decoration};`);
  if (color) out.push(`color: ${color};`);
  if (indent !== undefined) out.push(`text-indent: ${indent}em;`);
  return out;
}

// Publish plans are collaborator-editable project data, so every value that
// reaches the stylesheet is checked against its type here.
const FONT_STYLES: readonly FontStyle[] = ['normal', 'italic'];
const TEXT_ALIGNS: readonly TextAlign[] = [
  'left',
  'right',
  'center',
  'justify',
];
const TEXT_TRANSFORMS: readonly TextTransform[] = [
  'none',
  'uppercase',
  'lowercase',
  'capitalize',
];
const TEXT_DECORATIONS: readonly TextDecoration[] = [
  'none',
  'underline',
  'line-through',
];

/** The value if it is one of `allowed`, otherwise undefined. */
function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[]
): T | undefined {
  return allowed.includes(value as T) ? (value as T) : undefined;
}

/** A finite number, otherwise undefined. */
export function cssNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

/**
 * A colour safe to emit into CSS: a hex colour, a colour name, or an
 * rgb()/hsl() function with numeric arguments. Anything else is dropped.
 */
export function cssColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = value.trim();
  return /^(?:#[0-9a-f]{3,8}|[a-z]+|(?:rgb|hsl)a?\([-+0-9.,%\s/]+\))$/i.test(v)
    ? v
    : undefined;
}

/** A hex colour safe to emit into CSS, or null. */
function safeCssColor(value: string | undefined): string | null {
  return value && /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)
    ? value
    : null;
}

function boxStyleDecls(
  b: NonNullable<ResolvedNodeStyle['box']>,
  { epub, start, end }: Target
): string[] {
  const out: string[] = [];
  const pt = (prop: string, value: unknown): void => {
    const n = cssNumber(value);
    if (n !== undefined) out.push(`${prop}: ${n}pt;`);
  };
  pt('margin-top', b.marginTop);
  pt('margin-bottom', b.marginBottom);
  pt(`margin-${start}`, b.marginLeft);
  pt(`margin-${end}`, b.marginRight);
  pt('padding-top', b.paddingTop);
  pt('padding-bottom', b.paddingBottom);
  pt(`padding-${start}`, b.paddingLeft);
  pt(`padding-${end}`, b.paddingRight);
  const background = cssColor(b.background);
  if (background) out.push(`background: ${background};`);
  const borderWidth = cssNumber(b.borderWidth);
  if (borderWidth !== undefined && borderWidth > 0)
    out.push(
      `border: ${borderWidth}pt solid ${cssColor(b.borderColor) ?? '#888'};`
    );
  if (!epub) pt('border-radius', b.borderRadius);
  return out;
}

function fontFamilyForToken(token: TextStyle['font']): string {
  if (!token) return PUBLISH_FONT_TOKENS.serifClassic.css;
  return (
    PUBLISH_FONT_TOKENS[token]?.css ?? PUBLISH_FONT_TOKENS.serifClassic.css
  );
}

function cssWeight(w: NonNullable<TextStyle['weight']>): string {
  switch (w) {
    case 'light':
      return '300';
    case 'normal':
      return '400';
    case 'medium':
      return '500';
    case 'semibold':
      return '600';
    case 'bold':
      return '700';
    default:
      return '400';
  }
}

function kebab(s: string): string {
  return s.replace(/([a-z])([A-Z0-9])/g, '$1-$2').toLowerCase();
}
