/**
 * Convert canonical Inkweld ProseMirror XML to GitHub-Flavored Markdown
 * with HTML span pass-through for lossy marks.
 *
 * The mapping is intentionally conservative — round-tripping through
 * `markdownToXml` will preserve content but not byte-for-byte equality
 * (e.g. blank lines may be normalized, attribute ordering may differ).
 *
 * Lossy mark preservation
 * -----------------------
 * Marks that have no native markdown syntax (comment, text_color,
 * text_background_color, …) are emitted as inline HTML
 * `<span data-mark="...">` so they survive a round-trip. The same form
 * is used by the XML serializer; see `../xml/serializer.ts`.
 *
 * elementRef encoding
 * -------------------
 * `<elementRef elementId="..." displayText="..." />` becomes a markdown
 * link whose href is an `inkweld://` URI. The encoder is injected so
 * callers can decide whether to scope the URI to a project (preferred)
 * or use the bare `inkweld://element/{id}` form.
 */
import type { AstElement, AstNode, AstText } from '../xml/ast';
import { parseXmlToAst } from '../xml/ast';
import { MARK_TO_TAG } from '../xml/tags';

/**
 * Strategy for encoding `<elementRef>` nodes as markdown links. Returns
 * the URL portion of the link (the encoder owns the choice between
 * `inkweld://{user}/{slug}/element/{id}` and `inkweld://element/{id}`).
 */
export type ElementRefHrefEncoder = (attrs: Record<string, unknown>) => string;

export interface XmlToMarkdownOptions {
  /**
   * Encoder for `elementRef` nodes. Defaults to the bare project-less
   * form (`inkweld://element/{elementId}`). Inkweld's MCP layer should
   * pass a project-scoped encoder.
   */
  encodeElementRefHref?: ElementRefHrefEncoder;
}

/** Convert an XML string to a markdown string. */
export function xmlToMarkdown(xml: string, options: XmlToMarkdownOptions = {}): string {
  const ast = parseXmlToAst(xml);
  const ctx: RenderContext = {
    encodeElementRefHref: options.encodeElementRefHref ?? defaultElementRefHrefEncoder,
  };
  const blocks = renderBlocks(ast, ctx);
  // Collapse 3+ blank lines to 2. We deliberately do NOT trim trailing
  // whitespace per line because that would destroy the two-space
  // markdown hard-break marker (`  \n`). We also avoid `String#trim()`
  // for the same reason — instead, strip only outer blank lines while
  // preserving a trailing hard-break (paragraph ending in `<hard_break/>`).
  const joined = blocks.join('\n\n').replaceAll(/\n{3,}/g, '\n\n');
  const head = joined.replace(/^\n+/, '');
  // Preserve a trailing `  \n` (hard break) by keeping a single newline
  // after at least two spaces; otherwise drop trailing newlines. We avoid
  // a regex here because /(\n+)$/ triggers a super-linear-backtracking
  // linter warning; a plain trailing-newline scan is linear-time.
  let end = head.length;
  while (end > 0 && head.codePointAt(end - 1) === 0x0a /* '\n' */) {
    end--;
  }
  const trailingNewlines = head.length - end;
  if (trailingNewlines > 0) {
    const before = head.slice(0, end);
    return before + (before.endsWith('  ') ? '\n' : '');
  }
  return head;
}

interface RenderContext {
  encodeElementRefHref: ElementRefHrefEncoder;
}

function defaultElementRefHrefEncoder(attrs: Record<string, unknown>): string {
  const id = typeof attrs['elementId'] === 'string' ? attrs['elementId'] : '';
  return `inkweld://element/${encodeURIComponent(id)}`;
}

function renderBlocks(nodes: AstNode[], ctx: RenderContext): string[] {
  const out: string[] = [];
  for (const node of nodes) {
    if (node.type === 'text') {
      // Free-floating text at the block level becomes its own paragraph.
      const txt = renderInlineNodes([node], ctx).trim();
      if (txt) out.push(txt);
      continue;
    }
    const rendered = renderBlockElement(node, ctx);
    if (rendered) out.push(rendered);
  }
  return out;
}

function renderBlockElement(node: AstElement, ctx: RenderContext): string {
  switch (node.name) {
    case 'paragraph':
      return renderInlineNodes(node.children, ctx);
    case 'heading': {
      const level = clampHeadingLevel(node.attrs['level']);
      return `${'#'.repeat(level)} ${renderInlineNodes(node.children, ctx)}`;
    }
    case 'blockquote': {
      const inner = renderBlocks(node.children, ctx).join('\n\n');
      return inner
        .split('\n')
        .map((l) => (l ? `> ${l}` : '>'))
        .join('\n');
    }
    case 'bullet_list':
    case 'bulletList':
      return renderList(node, '-', ctx);
    case 'ordered_list':
    case 'orderedList':
      return renderList(node, 'ordered', ctx);
    case 'code_block':
    case 'codeBlock': {
      const lang = stringAttr(node.attrs, 'lang') ?? stringAttr(node.attrs, 'language') ?? '';
      const content = collectRawText(node.children);
      // Pick a fence longer than the longest backtick run inside the
      // content so embedded ``` (or longer) sequences cannot close it
      // early. CommonMark §4.5 requires fences of at least 3 backticks.
      const fence = '`'.repeat(Math.max(3, longestBacktickRun(content) + 1));
      return fence + lang + '\n' + content + '\n' + fence;
    }
    case 'horizontal_rule':
    case 'horizontalRule':
    case 'hr':
      return '---';
    case 'image':
      return renderImage(node);
    case 'table':
      return renderTable(node, ctx);
    case 'speech':
      return renderSpeech(node, ctx);
    case 'passage':
      return `### ${renderInlineNodes(node.children, ctx).trim()}`;
    case 'choice':
      return `- ${renderInlineNodes(node.children, ctx).trim()}`;
    case 'story_step':
      // Instructions to the player have no words to show.
      return '';
    default:
      // Unknown block: best-effort render its children.
      if (node.children.length === 0) return '';
      return renderInlineNodes(node.children, ctx);
  }
}

/** Label suffix for a speech's `extension` attribute. */
const SPEECH_EXTENSION_LABELS: Record<string, string> = {
  os: ' (O.S.)',
  vo: ' (V.O.)',
};

/**
 * Render a conversation line as `**Name:** *(how)* line`. Markdown has no
 * speech construct, so the line flattens to a paragraph that still reads
 * naturally; it does not round-trip back into a `<speech>`.
 */
function renderSpeech(node: AstElement, ctx: RenderContext): string {
  const name = stringAttr(node.attrs, 'speakerName')?.trim() || 'Unknown';
  const extension = SPEECH_EXTENSION_LABELS[stringAttr(node.attrs, 'extension') ?? ''] ?? '';
  const parts = [`**${escapeMarkdownText(name + extension)}:**`];
  for (const child of node.children) {
    if (child.type !== 'element') continue;
    const inline = renderInlineNodes(child.children, ctx).trim();
    if (!inline) continue;
    parts.push(child.name === 'parenthetical' ? `*(${inline})*` : inline);
  }
  return parts.join(' ');
}

/**
 * Render a `<table>` as a GFM table.
 *
 * Lossy by necessity — GFM tables have no way to express merged cells or
 * column widths:
 *   - `colspan > 1` is expanded into trailing empty cells so the grid
 *     stays rectangular and every row keeps the same column count.
 *   - `rowspan` is ignored; the cell's text appears only in the row that
 *     declares it.
 *   - `colwidth` is dropped.
 *
 * Column alignment is taken from the first row's cells, matching GFM,
 * where alignment is a property of the column rather than the cell.
 */
function renderTable(node: AstElement, ctx: RenderContext): string {
  const rows = node.children.filter(
    (c): c is AstElement => c.type === 'element' && isTableRow(c.name)
  );
  if (rows.length === 0) return '';

  const grid = rows.map((row) =>
    row.children
      .filter((c): c is AstElement => c.type === 'element' && isTableCell(c.name))
      .flatMap((cell) => {
        const text = renderTableCell(cell, ctx);
        const span = cellSpan(cell.attrs['colspan']);
        // First slot carries the text; the rest pad the row out.
        return [text, ...Array.from({ length: span - 1 }, () => '')];
      })
  );

  const width = Math.max(...grid.map((r) => r.length));
  if (width === 0) return '';
  for (const row of grid) {
    while (row.length < width) row.push('');
  }

  const alignRow = rows[0].children
    .filter((c): c is AstElement => c.type === 'element' && isTableCell(c.name))
    .flatMap((cell) => {
      const span = cellSpan(cell.attrs['colspan']);
      const align = stringAttr(cell.attrs, 'align');
      return Array.from({ length: span }, () => align);
    });

  const delimiter = Array.from({ length: width }, (_, i) => {
    switch (alignRow[i]) {
      case 'left':
        return ':---';
      case 'center':
        return ':---:';
      case 'right':
        return '---:';
      default:
        return '---';
    }
  });

  const line = (cells: string[]): string => `| ${cells.join(' | ')} |`;

  return [line(grid[0]), line(delimiter), ...grid.slice(1).map(line)].join('\n');
}

function isTableRow(name: string): boolean {
  return name === 'table_row' || name === 'tableRow' || name === 'tr';
}

function isTableCell(name: string): boolean {
  return (
    name === 'table_cell' ||
    name === 'tableCell' ||
    name === 'td' ||
    name === 'table_header' ||
    name === 'tableHeader' ||
    name === 'th'
  );
}

function cellSpan(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(64, Math.trunc(n));
}

/**
 * Render one cell's content to a single markdown line. A cell holds
 * `paragraph+`; multiple paragraphs are joined with `<br/>` because a GFM
 * cell cannot contain a line break. Pipes are escaped so they do not split
 * the row on re-parse.
 */
function renderTableCell(cell: AstElement, ctx: RenderContext): string {
  const blocks = cell.children.filter((c): c is AstElement => c.type === 'element');

  // A well-formed cell wraps its content in `paragraph+`. Render each
  // paragraph's *children* so the wrapper itself is never emitted as an
  // inline node — an empty paragraph would otherwise surface as a
  // `<span data-mark="paragraph">` placeholder. Only a cell with no block
  // children at all falls back to rendering the cell's own children.
  const text =
    blocks.length > 0
      ? blocks
          .map((block) => renderInlineNodes(block.children, ctx).trim())
          .filter((t) => t !== '')
          .join('<br/>')
      : renderInlineNodes(cell.children, ctx).trim();

  return text.replaceAll('|', String.raw`\|`).replaceAll('\n', ' ');
}

function clampHeadingLevel(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 2;
  return Math.min(6, Math.max(1, Math.trunc(n)));
}

function renderList(
  node: AstElement,
  marker: '-' | 'ordered',
  ctx: RenderContext
): string {
  // Honor `order="N"` on ordered lists so XML→MD→XML round-trips and
  // visible numbering survive. Default per ProseMirror schema is 1.
  const startRaw = stringAttr(node.attrs, 'order') ?? stringAttr(node.attrs, 'start');
  const startNum = startRaw === undefined ? 1 : Number(startRaw);
  const start = Number.isFinite(startNum) && startNum >= 1 ? Math.trunc(startNum) : 1;
  const items: string[] = [];
  let index = 0;
  for (const child of node.children) {
    if (child.type !== 'element') continue;
    const isItem = child.name === 'list_item' || child.name === 'listItem' || child.name === 'li';
    if (!isItem) continue;
    const bullet = marker === '-' ? '-' : `${start + index}.`;
    items.push(renderListItem(child, bullet, ctx));
    index++;
  }
  return items.join('\n');
}

function renderListItem(
  node: AstElement,
  bullet: string,
  ctx: RenderContext
): string {
  const blocks = renderBlocks(node.children, ctx);
  if (blocks.length === 0) return `${bullet} `;
  const [first, ...rest] = blocks;
  const indent = ' '.repeat(bullet.length + 1);
  // Indent continuation lines (including those inside the FIRST block,
  // e.g. hard breaks) so markdown parsers keep them inside the item.
  const indentInside = (s: string): string =>
    s
      .split('\n')
      .map((l, idx) => (idx === 0 || !l ? l : indent + l))
      .join('\n');
  const firstIndented = indentInside(first);
  const restIndented = rest
    .join('\n\n')
    .split('\n')
    .map((l) => (l ? indent + l : l))
    .join('\n');
  return rest.length > 0
    ? `${bullet} ${firstIndented}\n${restIndented}`
    : `${bullet} ${firstIndented}`;
}

function renderImage(node: AstElement): string {
  const src = stringAttr(node.attrs, 'src') ?? '';
  const alt = stringAttr(node.attrs, 'alt') ?? '';
  const title = stringAttr(node.attrs, 'title');
  if (!src) return '';
  return title ? `![${alt}](${src} "${title}")` : `![${alt}](${src})`;
}

/**
 * Render a list of inline nodes (text runs and inline elements) as
 * markdown. Marks are applied in a stable order:
 *
 *   `code` (innermost) → `strong`/`em`/`s`/`u`/`sub`/`sup` → `link`
 *
 * Lossy marks (anything not in `MARK_TO_TAG`) wrap with inline HTML.
 */
function renderInlineNodes(nodes: AstNode[], ctx: RenderContext): string {
  let out = '';
  for (const n of nodes) {
    if (n.type === 'text') {
      out += renderTextRun(n);
    } else {
      out += renderInlineElement(n, ctx);
    }
  }
  return out;
}

function renderInlineElement(node: AstElement, ctx: RenderContext): string {
  switch (node.name) {
    case 'hard_break':
    case 'hardBreak':
    case 'br':
      return '  \n';
    case 'image':
      return renderImage(node);
    case 'elementRef': {
      const display =
        stringAttr(node.attrs, 'displayText') ??
        stringAttr(node.attrs, 'originalName') ??
        stringAttr(node.attrs, 'elementId') ??
        'link';
      const href = ctx.encodeElementRefHref(node.attrs);
      return `[${escapeMarkdownLinkText(display)}](${href})`;
    }
    case 'secureLink': {
      const display =
        stringAttr(node.attrs, 'displayText') ?? stringAttr(node.attrs, 'token') ?? 'link';
      const href = stringAttr(node.attrs, 'href') ?? '';
      return `[${escapeMarkdownLinkText(display)}](${href})`;
    }
    default: {
      // Unknown inline element — most likely a lossy mark that wasn't
      // collapsed into a `marks` map by the AST parser (anything not in
      // `TAG_TO_MARK`, e.g. `<comment>`, `<text_color>`). Preserve it as
      // an inline `<span data-mark="...">` so it survives a round-trip.
      const inner = renderInlineNodes(node.children, ctx);
      const isLossyMarkLike = node.children.every(
        (c) => c.type === 'text' || (c.type === 'element' && isInlineLike(c.name))
      );
      if (!isLossyMarkLike) return inner;
      return `<span ${spanAttrString(node.name, node.attrs)}>${inner}</span>`;
    }
  }
}

function isInlineLike(name: string): boolean {
  // Conservative inline allow-list: marks-as-tags, breaks, and refs.
  return (
    name === 'hard_break' ||
    name === 'hardBreak' ||
    name === 'br' ||
    name === 'image' ||
    name === 'elementRef' ||
    name === 'secureLink' ||
    name === 'span'
  );
}

function renderTextRun(node: AstText): string {
  const text = escapeMarkdownText(node.text);
  const marks = node.marks ?? {};
  const markEntries = Object.entries(marks);
  if (markEntries.length === 0) return text;

  // Order: code → emphasis-like → link → lossy. Linkifying last keeps
  // the bracketed text containing the formatting.
  const codeMark = marks['code'];
  const linkMark = marks['link'];
  const emphasisOrder = ['strong', 'em', 's', 'u', 'sup', 'sub'] as const;
  const lossy = markEntries
    .filter(([k]) => !MARK_TO_TAG[k])
    .map(([k, v]) => [k, v] as [string, Record<string, unknown>])
    // Stable order for diffability.
    .sort((a, b) => a[0].localeCompare(b[0]));

  let result = text;

  if (codeMark) {
    // Code formatting: wrap in backticks. The text inside `<code>` is
    // already escaped above which is wrong for code spans (they preserve
    // verbatim text), so use the raw original.
    const raw = node.text;
    // Pick a backtick run longer than any backtick run inside the text.
    const longest = (raw.match(/`+/g) ?? []).reduce(
      (max, run) => Math.max(max, run.length),
      0
    );
    const fence = '`'.repeat(longest + 1);
    const pad = raw.startsWith('`') || raw.endsWith('`') ? ' ' : '';
    result = `${fence}${pad}${raw}${pad}${fence}`;
  }

  for (const m of emphasisOrder) {
    if (!marks[m]) continue;
    switch (m) {
      case 'strong':
        result = `**${result}**`;
        break;
      case 'em':
        result = `*${result}*`;
        break;
      case 's':
        result = `~~${result}~~`;
        break;
      case 'u':
        result = `<u>${result}</u>`;
        break;
      case 'sup':
        result = `<sup>${result}</sup>`;
        break;
      case 'sub':
        result = `<sub>${result}</sub>`;
        break;
    }
  }

  for (const [name, attrs] of lossy) {
    result = `<span ${spanAttrString(name, attrs)}>${result}</span>`;
  }

  if (linkMark) {
    const href = stringAttr(linkMark, 'href') ?? '';
    const title = stringAttr(linkMark, 'title');
    result = title
      ? `[${result}](${href} "${title}")`
      : `[${result}](${href})`;
  }

  return result;
}

function spanAttrString(markName: string, attrs: Record<string, unknown>): string {
  const parts = [`data-mark="${escapeAttr(markName)}"`];
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null) continue;
    const str =
      typeof v === 'object'
        ? JSON.stringify(v)
        : // eslint-disable-next-line @typescript-eslint/no-base-to-string -- intentional primitive coercion
          String(v);
    parts.push(`${k}="${escapeAttr(str)}"`);
  }
  return parts.join(' ');
}

function escapeAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;');
}

/**
 * Escape characters that have special meaning in markdown body text.
 * We deliberately do NOT escape `*`/`_` inside words (e.g. `foo_bar`)
 * because most markdown parsers don't treat them as emphasis there;
 * over-escaping makes for noisy output.
 */
function escapeMarkdownText(text: string): string {
  return text
    .replaceAll('\\', String.raw`\\`)
    .replaceAll('`', String.raw`\``)
    // Escape leading block markers: heading (#), blockquote (>), bullet
    // list markers (-, +, *) and ordered-list markers ("1." / "1)").
    // Without escaping `*` and ordered markers, paragraphs that begin
    // with text like `* foo` or `1. foo` get re-parsed as lists.
    // NOSONAR(typescript:S5852) - linear: anchored, single line, no nested quantifiers.
    .replaceAll(/^(\s*)([#>\-+*])/gm, '$1\\$2') // NOSONAR
    // NOSONAR(typescript:S5852) - linear: anchored, bounded `\d+`.
    .replaceAll(/^(\s*)(\d+)([.)])/gm, '$1$2\\$3') // NOSONAR
    // Escape brackets (used in links).
    .replaceAll('[', String.raw`\[`)
    .replaceAll(']', String.raw`\]`);
}

function escapeMarkdownLinkText(text: string): string {
  return text.replaceAll('[', String.raw`\[`).replaceAll(']', String.raw`\]`);
}

function stringAttr(attrs: Record<string, unknown>, key: string): string | undefined {
  const v = attrs[key];
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return undefined;
}

function collectRawText(nodes: AstNode[]): string {
  let out = '';
  for (const n of nodes) {
    if (n.type === 'text') out += n.text;
    else out += collectRawText(n.children);
  }
  return out;
}

/** Longest run of consecutive backticks anywhere in `s`. */
function longestBacktickRun(s: string): number {
  let max = 0;
  let cur = 0;
  for (const ch of s) {
    if (ch === '`') {
      cur++;
      if (cur > max) max = cur;
    } else {
      cur = 0;
    }
  }
  return max;
}
