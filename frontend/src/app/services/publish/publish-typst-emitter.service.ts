import { inject, Injectable } from '@angular/core';
import {
  type DocNodeKey,
  type PageStyle,
  PUBLISH_FONT_TOKENS,
  type PublishStyles,
  type TextStyle,
} from '@models/publish-style';

import { PublishStyleResolverService } from './publish-style-resolver.service';

/**
 * Page configuration per page-size token.
 *
 * Typst's `#set page(paper: ...)` only accepts a fixed list of named paper
 * sizes (a4, a5, us-letter, etc.). For our custom book sizes (us-trade,
 * pocket) we instead emit explicit `width:` and `height:` arguments and
 * omit the `paper:` argument entirely.
 */
type PageDims =
  | { kind: 'paper'; paper: string }
  | { kind: 'custom'; width: string; height: string };

const PAGE_TYPST: Record<PageStyle['size'], PageDims> = {
  'us-letter': { kind: 'paper', paper: '"us-letter"' },
  'us-trade': { kind: 'custom', width: '6in', height: '9in' },
  a4: { kind: 'paper', paper: '"a4"' },
  a5: { kind: 'paper', paper: '"a5"' },
  b5: { kind: 'paper', paper: '"iso-b5"' },
  pocket: { kind: 'custom', width: '4.25in', height: '6.87in' },
};

/**
 * Emits a Typst preamble for a {@link PublishStyles} tree. The preamble:
 *
 * - Sets `#set page(...)` from the page style.
 * - Sets `#set text(...)` from the base text style.
 * - Defines helper functions (`#let doc-heading-1`, `doc-blockquote`,
 *   `doc-picture`, `chapter-title`, `scene-break`, `wb-entry`, `wb-field`,
 *   ...) used by the PDF generator when emitting markup.
 *
 * Generators concatenate the preamble with the document body produced via
 * the helper functions.
 */
@Injectable({ providedIn: 'root' })
export class PublishTypstEmitterService {
  private readonly resolver = inject(PublishStyleResolverService);

  emitPreamble(styles: PublishStyles | undefined | null): string {
    const page = this.resolver.resolvePage(styles);
    const base = this.resolver.resolveNode(styles, 'paragraph').text;
    const ch = this.resolver.resolveChapterTitle(styles);
    const sb = this.resolver.resolveSceneBreak(styles);

    // Page setup
    const dims = PAGE_TYPST[page.size] ?? {
      kind: 'paper' as const,
      paper: '"us-letter"',
    };
    const paperLine =
      dims.kind === 'paper'
        ? `  paper: ${dims.paper},`
        : `  width: ${dims.width},\n  height: ${dims.height},`;
    const numbering = pageNumberingExpr(page.pageNumbers);
    const twoColumns = page.columns === 2;
    const columnsLine = twoColumns ? '\n  columns: 2,' : '';
    const columnGutterRule = twoColumns
      ? [`#set columns(gutter: ${page.columnGap}in)`]
      : [];

    // Paragraph defaults
    // CSS line-height is a unitless multiplier on font-size that includes
    // the glyph box; Typst `leading` is the additional gap inserted
    // between consecutive lines, on top of the glyph box. Convert by
    // subtracting 1 (clamped at 0): line-height 1.0 -> leading 0em
    // (single spaced, lines touch), 1.5 -> 0.5em, 2.0 -> 1em (double).
    const indent = base.firstLineIndent ?? 1.25;
    const lineHeight = base.lineHeight ?? 1.45;
    const leading = Math.max(0, lineHeight - 1);

    // Helper: heading levels 1-6
    const headingHelpers: string[] = [];
    for (
      let lvl = 1 as 1 | 2 | 3 | 4 | 5 | 6;
      lvl <= 6;
      lvl = (lvl + 1) as 1 | 2 | 3 | 4 | 5 | 6
    ) {
      const key = `heading${lvl}` as DocNodeKey;
      const r = this.resolver.resolveNode(styles, key);
      const headingText = `text(${typstTextArgs(r.text)}, body)`;
      const headingBody =
        r.text.transform === 'uppercase'
          ? `upper(${headingText})`
          : headingText;
      headingHelpers.push(
        `#let doc-heading-${lvl}(side: ${typstAlign(r.text.align) ?? 'start'}, body) = block(sticky: true, width: 100%, above: ${r.box?.marginTop ?? 12}pt, below: ${r.box?.marginBottom ?? 6}pt, align(side, par(justify: false, ${headingBody})))`
      );
    }

    // Helper: blockquote
    const bq = this.resolver.resolveNode(styles, 'blockquote');
    // Helper: code block
    const cb = this.resolver.resolveNode(styles, 'codeBlock');

    // Helper: chapter title. Honors align (center/right) and uppercase
    // transform on the title text style; numbering prefix is rendered
    // with its own (typically smaller) text style above the title.
    const chTitleInner = wrapAlignTransform(
      ch.text,
      `[#text(${typstTextArgs(ch.text)})[#body]]`
    );
    const chNumWrapped = chapterNumberPrefixExpr(ch.numberPrefix);
    const chPageBreak = ch.pageBreakBefore ? '  pagebreak(weak: true)\n' : '';
    // In two columns a chapter title that opens its own page spans both
    // columns as a float at the top of the page. Without a page break the
    // title stays in the flow, so it is not pulled away from the chapter's
    // first lines (or up above the previous chapter's last ones).
    const chBlockOpen =
      twoColumns && ch.pageBreakBefore
        ? `place(top, float: true, scope: "parent", clearance: ${ch.box.marginBottom ?? 24}pt, block(width: 100%)`
        : `block(above: ${ch.box.marginTop ?? 48}pt, below: ${ch.box.marginBottom ?? 24}pt)`;
    const chBlockClose = twoColumns && ch.pageBreakBefore ? ')' : '';

    // Helper: worldbuilding entry + field
    const wb = this.resolver.resolveWorldbuildingEntry(styles, undefined);
    // Entries are not boxed in print: a box's border, inset and margins cost
    // a lot of page for little. The entry border instead draws a rule under
    // the title, in the title's colour, which also separates entries.
    const wbRule = wb.entryBox.borderWidth
      ? `#line(length: 100%, stroke: ${Math.max(0.75, wb.entryBox.borderWidth * 1.5)}pt + ${typstColor(wb.entryTitle.color ?? '#333333')})`
      : '';
    const wbSectionTitleStyle = styles?.worldbuilding?.sectionTitle ?? {};
    const wbSectionTitleFlow = `block(sticky: true, above: 28pt, below: 6pt)[#outline-entry(1, body)#text(${typstTextArgs(wbSectionTitleStyle)})[#body]]`;

    const out: string[] = [
      `#set page(
${paperLine}
  margin: (top: ${page.marginTop}in, bottom: ${page.marginBottom}in, inside: ${page.marginInside}in, outside: ${page.marginOutside}in),
  numbering: ${numbering},${columnsLine}
)`,
      ...columnGutterRule,
      `#set text(
  font: ${typstFontList(base.font)},
  size: ${base.fontSize ?? 11}pt,
  fill: ${typstColor(base.color)},
)`,
      `#set par(
  leading: ${leading.toFixed(2)}em,
  first-line-indent: (amount: ${indent}em, all: false),
  justify: ${base.align === 'justify' ? 'true' : 'false'},
)`,
      // The quotation marks of a text are curled before it gets here, in the
      // book's language, unless the writer wants them as typed.
      `#set smartquote(enabled: false)`,
      // Every font of the app has these signs.
      `#set list(marker: ([•], [–]))`,
      // A cell is too narrow to stretch its lines to the same width.
      `#show table: set par(justify: false, first-line-indent: 0pt)`,
      ...headingHelpers,
      // A line that the writer set to one side with the toolbar.
      `#let doc-aligned(side, body) = align(side, par(justify: false, ..if side != left { (first-line-indent: 0pt) }, body))`,
      // Empty lines that the writer left between two paragraphs.
      `#let empty-lines(count) = context v(count * (measure[X].height + par.leading.to-absolute()) + par.spacing.to-absolute(), weak: true)`,
      // A picture is never wider than `most` of the text around it. Without
      // `contain`, Typst crops one that is taller than the page.
      `#let doc-picture(path, width: none, most: 100%, side: center, alt: none, caption: none) = align(side, block(above: 10pt, below: 10pt, breakable: false, layout(size => {
  let room = most * size.width
  image(path, width: if width == none { room } else { calc.min(width, room) }, fit: "contain", alt: alt)
  if caption != none { block(above: 4pt, text(size: 0.85em, style: "italic", caption)) }
})))`,
      `#let doc-blockquote(body) = block(inset: (left: ${bq.box?.marginLeft ?? 24}pt, right: ${bq.box?.marginRight ?? 24}pt), above: ${bq.box?.marginTop ?? 10}pt, below: ${bq.box?.marginBottom ?? 10}pt)[#text(${typstTextArgs(bq.text)})[#body]]`,
      `#let doc-code-block(body) = block(fill: ${typstColor(cb.box?.background ?? '#f5f5f5')}, inset: ${cb.box?.paddingLeft ?? 12}pt, above: ${cb.box?.marginTop ?? 10}pt, below: ${cb.box?.marginBottom ?? 10}pt, radius: ${cb.box?.borderRadius ?? 4}pt)[#text(${typstTextArgs(cb.text)})[#raw(body)]]`,
      // An invisible heading puts each chapter in the table of contents
      // and the PDF bookmarks without changing how the title looks.
      `#let outline-entry(level, body) = place(hide(heading(level: level, outlined: true, bookmarked: true, body)))`,
      `#let chapter-title(num: none, body) = {
${chPageBreak}  ${chBlockOpen}[
    #outline-entry(1, body)
    #if num != none [#${chNumWrapped}]
    #${chTitleInner}
  ]${chBlockClose}
}`,
      `#let scene-break(text-content) = block(above: ${sb.box.marginTop ?? 18}pt, below: ${sb.box.marginBottom ?? 18}pt)[#align(center)[#text(${typstTextArgs(sb.text)})[#text-content]]]`,
      // The title (with its rule) is sticky so it is never left alone at the
      // foot of a page. The outline entry sits inside it: as the entry's
      // first content it would otherwise start the entry on a page the title
      // has left.
      `#let wb-entry-body(title, body) = [
  #block(sticky: true, below: 6pt)[#outline-entry(2, title)#text(${typstTextArgs(wb.entryTitle)})[#title]${wbRule ? `#v(-4pt)${wbRule}` : ''}]
  #body
]`,
      // An entry with an authored background becomes a padded panel so its
      // text does not run to the edge: a colour or gradient fill, or an
      // image cover-fitted behind it under a light veil (as the editor does)
      // so the text stays readable. An image panel is measured to size the
      // image, so it is kept on one page. An entry too long for one, as a
      // prose tab can make it, goes without the image: it would be cut off.
      `#let wb-entry(title, body, fill: none, bg-image: none) = {
  let pad = (x: ${wb.entryBox.paddingLeft ?? 12}pt, y: ${wb.entryBox.paddingTop ?? 8}pt)
  let panel = fill != none or bg-image != none
  block(above: ${(wb.entryBox.marginTop ?? 12) + 6}pt, below: ${wb.entryBox.marginBottom ?? 12}pt, if bg-image != none {
    layout(size => {
      let inner = block(width: size.width, inset: pad, wb-entry-body(title, body))
      let h = measure(inner).height
      if h > size.height { return inner }
      block(breakable: false, radius: ${wb.entryBox.borderRadius ?? 4}pt, clip: true, {
        place(image(bg-image, width: size.width, height: h, fit: "cover"))
        place(rect(width: size.width, height: h, fill: white.transparentize(22%)))
        inner
      })
    })
  } else {
    block(width: 100%, fill: fill, inset: if panel { pad } else { 0pt }, radius: if panel { ${wb.entryBox.borderRadius ?? 4}pt } else { 0pt }, wb-entry-body(title, body))
  })
}`,
      `#let wb-tab(title, body) = {
  block(sticky: true, above: 8pt, below: 4pt)[#text(${typstTextArgs(wb.tabHeading)})[#title]]
  body
}`,
      `#let wb-field(label, value) = grid(columns: (auto, 1fr), column-gutter: 8pt, [#text(${typstTextArgs(wb.fieldLabel)})[#label]], [#text(${typstTextArgs(wb.fieldValue)})[#value]])`,
      // Worldbuilding fields on the schema's 12-column layout grid: each cell
      // holds a field's label above its value and spans the field's columns.
      // A cell is never split, so a label is not parted from its value.
      // Its paragraphs (long-text lines) are not indented like body text.
      `#let wb-fields(..cells) = grid(columns: (1fr,) * 12, column-gutter: 8pt, row-gutter: 6pt, ..cells)`,
      `#let wb-cell(label, value) = block(breakable: false)[#block(below: 2pt)[#text(${typstTextArgs(wb.fieldLabel)})[#label]]#text(${typstTextArgs(wb.fieldValue)})[#set par(first-line-indent: 0pt, spacing: 0.7em);#value]]`,
      // In two columns a section title that opens its own page (`float:
      // true`, right after a page break) spans both columns as a float at
      // the top of the page. Any other one stays in the flow: a parent-scope
      // float is lifted to the top of the current page, above content that
      // comes before it in the book.
      twoColumns
        ? `#let wb-section-title(body, float: false) = if float { place(top, float: true, scope: "parent", clearance: 12pt, block(width: 100%)[#outline-entry(1, body)#text(${typstTextArgs(wbSectionTitleStyle)})[#body]]) } else { ${wbSectionTitleFlow} }`
        : `#let wb-section-title(body, float: false) = ${wbSectionTitleFlow}`,
    ];

    return out.join('\n\n') + '\n\n';
  }
}

function pageNumberingExpr(mode: PageStyle['pageNumbers']): string {
  if (mode === 'none') return 'none';
  if (mode === 'roman') return '"i"';
  return '"1"';
}

function chapterNumberPrefixExpr(numberPrefix: TextStyle): string {
  const numAlign = typstAlign(numberPrefix.align);
  const inner = `[#text(${typstTextArgs(numberPrefix)})[#num]]`;
  const aligned = numAlign && numAlign !== 'left';
  if (numberPrefix.transform === 'uppercase') {
    return aligned ? `align(${numAlign})[#upper(${inner})]` : `upper(${inner})`;
  }
  return aligned ? `align(${numAlign})[${inner}]` : inner;
}

function typstFontList(token: TextStyle['font']): string {
  if (!token) return `("${PUBLISH_FONT_TOKENS.serifClassic.typst}",)`;
  const primary =
    PUBLISH_FONT_TOKENS[token]?.typst ?? PUBLISH_FONT_TOKENS.serifClassic.typst;
  return `("${primary}",)`;
}

export function typstColor(hexOrName: string | undefined): string {
  // Only accept #RGB / #RRGGBB / #RRGGBBAA. Anything else (named colors,
  // CSS functions, attacker-controlled strings) falls back to the default
  // text color so we never emit unvalidated content into the Typst source.
  if (
    typeof hexOrName === 'string' &&
    /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(hexOrName)
  ) {
    return `rgb("${hexOrName}")`;
  }
  return 'rgb("#111111")';
}

function typstAlign(a: TextStyle['align']): string | null {
  switch (a) {
    case 'center':
      return 'center';
    case 'right':
      return 'right';
    case 'left':
      return 'left';
    default:
      return null;
  }
}

function typstTextArgs(s: TextStyle): string {
  const parts: string[] = [];
  if (s.font) parts.push(`font: ${typstFontList(s.font)}`);
  if (s.fontSize !== undefined) parts.push(`size: ${s.fontSize}pt`);
  if (s.weight) parts.push(`weight: "${typstWeight(s.weight)}"`);
  if (s.style === 'italic') parts.push(`style: "italic"`);
  if (s.color) parts.push(`fill: ${typstColor(s.color)}`);
  if (s.transform === 'uppercase') parts.push(`tracking: 0.05em`);
  return parts.join(', ');
}

/**
 * Wraps `body` in `#align(...)` and/or `#upper(...)` calls when the text
 * style requests an explicit alignment (other than the document default
 * left/justify) or an uppercase transform. Returns `body` unchanged when
 * neither transform applies. The Typst body argument supplied by the
 * caller must already be a valid expression (e.g. `[#text(...)[#body]]`).
 */
function wrapAlignTransform(s: TextStyle, body: string): string {
  let out = body;
  if (s.transform === 'uppercase') {
    out = `upper(${out})`;
  }
  const align = typstAlign(s.align);
  if (align && align !== 'left') {
    // Inside align's content block `out` is markup again, so it needs its
    // own `#`; without it `upper(...)` printed as literal text.
    out = `align(${align})[#${out}]`;
  }
  return out;
}

function typstWeight(w: NonNullable<TextStyle['weight']>): string {
  switch (w) {
    case 'light':
      return 'light';
    case 'medium':
      return 'medium';
    case 'semibold':
      return 'semibold';
    case 'bold':
      return 'bold';
    default:
      return 'regular';
  }
}
