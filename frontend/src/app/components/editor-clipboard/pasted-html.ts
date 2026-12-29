import { distantTarget, mayHoldAddress, piecesOf } from '@utils/web-addresses';

import { cleanOfficeHtml } from './office-html';
import { paragraphsOf } from './pasted-text';
import { fitSpans } from './table-spans';

/** What this editor puts on everything that is copied from it. */
const OWN_COPY = '[data-pm-slice]';

/** Rows and cells without their table. ProseMirror puts one around them. */
const TABLE_PART =
  /^\s*(?:<meta [^>]*>\s*)*<(?:thead|tbody|tfoot|caption|colgroup|col|tr|td|th)\b/i;

const NOT_SHOWN = /display\s*:\s*none/i;

/** Line ends of the source count in these styles, as in `pre-wrap`. */
const KEEPS_LINE_ENDS =
  /white-space(?:-collapse)?\s*:\s*(?:break-spaces|preserve)/i;

const HEADINGS = 'h1, h2, h3, h4, h5, h6';

/** Elements that begin a line of their own. */
const BLOCKS =
  'address, article, aside, blockquote, caption, center, dd, details, ' +
  'dialog, div, dl, dt, fieldset, figcaption, figure, footer, form, header, ' +
  'hr, li, main, nav, ol, p, pre, section, summary, table, td, th, ul, ' +
  HEADINGS;

/** Elements that show something without holding text. */
const PICTURES = 'img, svg, picture, video, audio, canvas, object, embed, hr';

/** How browsers show a text file: as one block whose lines wrap. */
const TEXT_FILE =
  'pre[style*="wrap: break-word"][style*="white-space: pre-wrap"]:only-child';

/** Texts in which an address stays as it is. */
const NO_LINKS = 'a, code';

/**
 * Prepare HTML from another program for the editor. ProseMirror reads the
 * elements it knows, but it drops the empty lines and line ends that web pages
 * and mail programs write in their own ways, and takes over what Word only
 * shows as a comment or hides. Text copied from this editor stays as it is.
 */
export function cleanPastedHtml(html: string): string {
  if (TABLE_PART.test(html)) return html;
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  if (body.querySelector(OWN_COPY)) return html;

  const before = body.innerHTML;
  cleanOfficeHtml(body);
  readTextFile(body);
  readStyles(body);
  readMarks(body);
  body.querySelectorAll('table').forEach(fitSpans);
  keepEmptyLines(body);
  linkAddresses(body);
  const after = body.innerHTML;
  return after === before ? html : after;
}

/** Read a chapter that was saved as a text file as text, not as a block. */
function readTextFile(body: HTMLElement): void {
  for (const end of body.querySelectorAll('br.Apple-interchange-newline')) {
    end.remove();
  }
  const file = body.querySelector(TEXT_FILE);
  if (!file || file.childElementCount > 0) return;
  const lines = paragraphsOf(file.textContent).map(line => {
    const paragraph = body.ownerDocument.createElement('p');
    paragraph.setAttribute('style', 'white-space: pre-wrap');
    paragraph.textContent = line;
    return paragraph;
  });
  file.replaceWith(...lines);
}

/** Take out what isn't shown, and keep the line ends that are. */
function readStyles(body: HTMLElement): void {
  for (const element of body.querySelectorAll('[style]')) {
    const style = element.getAttribute('style')!;
    if (NOT_SHOWN.test(style)) element.remove();
    else if (KEEPS_LINE_ENDS.test(style)) {
      element.setAttribute('style', `${style}; white-space: pre-wrap`);
    }
  }
}

function readMarks(body: HTMLElement): void {
  // Word for the web ends every paragraph with a space in a mark of its own.
  for (const mark of body.querySelectorAll('span.EOP')) mark.remove();

  // A tracked deletion says who deleted the text or when. Without that it is
  // text that was struck through.
  for (const deleted of body.querySelectorAll('del')) {
    if (deleted.matches('[cite], [datetime]')) {
      deleted.remove();
      continue;
    }
    const struck = body.ownerDocument.createElement('s');
    struck.append(...deleted.childNodes);
    deleted.replaceWith(struck);
  }

  // Links into the copied document and to files beside it lead nowhere here.
  for (const link of body.querySelectorAll('a[href]')) {
    const href = distantTarget(link.getAttribute('href'));
    if (href) link.setAttribute('href', href);
    else link.replaceWith(...link.childNodes);
  }
}

/**
 * Turn the line breaks that show as an empty line into empty paragraphs:
 * `<div><br></div>` of mail programs, `<br>` between two paragraphs as Google
 * Docs writes it, `<p><br> </p>`. A line break at the end of a block shows
 * nothing and goes. Line breaks inside a text stay.
 */
function keepEmptyLines(body: HTMLElement): void {
  const breaks = [...body.querySelectorAll('br')].filter(
    lineBreak => !lineBreak.closest('pre')
  );
  breaks.forEach(moveOutOfInline);
  for (const lineBreak of breaks) {
    const isFirst = !isLineBreak(neighbour(lineBreak, 'previousSibling'));
    if (lineBreak.isConnected && isFirst) replaceLineBreaks(lineBreak);
  }
}

/** `<b>text<br></b>` shows the same as `<b>text</b><br>`. */
function moveOutOfInline(lineBreak: Element): void {
  let parent = lineBreak.parentElement!;
  while (parent.localName !== 'body' && !parent.matches(BLOCKS)) {
    if (!sibling(lineBreak, 'nextSibling')) parent.after(lineBreak);
    else if (!sibling(lineBreak, 'previousSibling')) parent.before(lineBreak);
    else return;
    if (!isShown(parent)) parent.remove();
    parent = lineBreak.parentElement!;
  }
}

/** Replace the line breaks that begin here, unless they stand inside a text. */
function replaceLineBreaks(first: Element): void {
  const run = [first];
  let after = neighbour(first, 'nextSibling');
  while (isLineBreak(after)) {
    run.push(after);
    after = neighbour(after, 'nextSibling');
  }
  const before = neighbour(first, 'previousSibling');
  const isAfterText = !!before && !isBlock(before);
  const isBeforeText = !!after && !isBlock(after);
  if (isAfterText && isBeforeText) return;

  // The first one after a text only ends its line.
  const lines = run
    .slice(isAfterText ? 1 : 0)
    .map(() => first.ownerDocument.createElement('p'));
  const parent = first.parentElement!;
  if (!parent.matches(`p, ul, ol, ${HEADINGS}`)) first.before(...lines);
  else if (isAfterText) parent.after(...lines);
  else if (isBeforeText) parent.before(...lines);
  else if (parent.localName === 'p') parent.replaceWith(...lines);
  for (const lineBreak of run) lineBreak.remove();
}

type Direction = 'previousSibling' | 'nextSibling';

/** The next thing in this direction that shows something. */
function neighbour(node: Node, direction: Direction): Node | null {
  let next = node[direction];
  while (next && !isShown(next)) next = next[direction];
  return next;
}

/** The same, past line breaks. */
function sibling(node: Node, direction: Direction): Node | null {
  let next = neighbour(node, direction);
  while (isLineBreak(next)) next = neighbour(next, direction);
  return next;
}

function isLineBreak(node: Node | null): node is Element {
  return node?.nodeName === 'BR';
}

function isShown(node: Node): boolean {
  if (/[^ \t\r\n\f]/.test(node.textContent ?? '')) {
    return node.nodeType === Node.TEXT_NODE || isElement(node);
  }
  return isElement(node) && (isBlock(node) || holds(node, `br, ${PICTURES}`));
}

function isBlock(node: Node): boolean {
  return isElement(node) && holds(node, BLOCKS);
}

function holds(element: Element, selector: string): boolean {
  return element.matches(selector) || !!element.querySelector(selector);
}

function isElement(node: Node): node is Element {
  return node.nodeType === Node.ELEMENT_NODE;
}

/** Make links of the web addresses that stand in the text. */
function linkAddresses(body: HTMLElement): void {
  const page = body.ownerDocument;
  const walker = page.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const text of texts) {
    if (!mayHoldAddress(text.data)) continue;
    if (text.parentElement?.closest(NO_LINKS)) continue;
    const pieces = piecesOf(text.data).map(piece => {
      if (!piece.href) return piece.text;
      const link = page.createElement('a');
      link.setAttribute('href', piece.href);
      link.textContent = piece.text;
      return link;
    });
    text.replaceWith(...pieces);
  }
}
