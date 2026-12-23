/**
 * Low-level scanning shared by the Yjs parser (`./parser.ts`) and the AST
 * parser (`./ast.ts`), so both agree on what is markup and what is text.
 *
 * Content often comes from an LLM, which writes `3 < 5` or `<3` without
 * escaping it. A `<` that doesn't start a comment or a tag is therefore text:
 * the parsers must never stop there and drop the rest of the document.
 */
import { decodeXmlEntities } from './entities';

const OPENING_TAG = /<([a-zA-Z_][a-zA-Z0-9_-]*)/y;
const CLOSING_TAG = /<\/([a-zA-Z_][a-zA-Z0-9_-]*)\s*>/y;

export interface TagMatch {
  name: string;
  /** Offset just after the match. */
  end: number;
}

/** The `<name` of an opening tag at `pos`; its attributes start at `end`. */
export function matchOpeningTag(xml: string, pos: number): TagMatch | null {
  return matchTag(OPENING_TAG, xml, pos);
}

/** The whole `</name>` at `pos`. */
export function matchClosingTag(xml: string, pos: number): TagMatch | null {
  return matchTag(CLOSING_TAG, xml, pos);
}

/**
 * Runs a sticky regex at `pos` without copying the rest of the input, which
 * would make parsing quadratic in input size.
 */
function matchTag(re: RegExp, xml: string, pos: number): TagMatch | null {
  re.lastIndex = pos;
  const match = re.exec(xml);
  return match && { name: match[1], end: re.lastIndex };
}

/**
 * Refuse a closing tag that belongs to another element. Consuming it would
 * turn malformed XML into a different document than the author wrote. Names
 * match case-insensitively.
 */
export function assertClosingTag(name: string, openTag: string, pos: number): void {
  if (name.toLowerCase() !== openTag.toLowerCase()) {
    throw new Error(`Mismatched closing tag </${name}> while inside <${openTag}> at offset ${pos}`);
  }
}

/** End of the text that starts at `pos`: the next comment or tag, or the end. */
export function textEnd(xml: string, pos: number): number {
  // The character at `pos` is text, whatever it is.
  let end = xml.indexOf('<', pos + 1);
  while (end !== -1 && !startsMarkup(xml, end)) end = xml.indexOf('<', end + 1);
  return end === -1 ? xml.length : end;
}

function startsMarkup(xml: string, pos: number): boolean {
  return (
    xml.startsWith('<!--', pos) ||
    matchOpeningTag(xml, pos) !== null ||
    matchClosingTag(xml, pos) !== null
  );
}

/** Offset just after the comment at `pos`. */
export function skipComment(xml: string, pos: number): number {
  const end = xml.indexOf('-->', pos + 4);
  if (end === -1) throw new Error(`Comment is never closed at offset ${pos}`);
  return end + 3;
}

/** Offset just after a leading `<?xml …?>`, or 0. */
export function skipXmlDeclaration(xml: string): number {
  return /^\s*<\?xml\s[^>]*>/.exec(xml)?.[0].length ?? 0;
}

/** Whitespace with a line break: the layout between blocks, not text. */
export function isBlankLineBreak(text: string): boolean {
  return !text.trim() && text.includes('\n');
}

export interface ParsedAttrs {
  attrs: Record<string, string>;
  /** At the tag's `>` or `/>`, or where the scan gave up when not `closed`. */
  cursor: number;
  /** False when a `<` or the end of the input came before the tag's `>`. */
  closed: boolean;
}

const ATTR_NAME_START = /[a-zA-Z_:]/;
const ATTR_NAME_CHAR = /[a-zA-Z0-9_:.-]/;

/**
 * Scans an opening tag's attributes by hand rather than with a backtracking
 * regex. On a malformed attribute the cursor skips the whole name it just
 * read, and a missing closing quote is remembered, so no stretch of input is
 * rescanned.
 */
export function parseAttributes(xml: string, start: number): ParsedAttrs {
  const attrs: Record<string, string> = {};
  let cursor = start;
  // Once a quote char has no closing match after some position, it has none
  // after any later position either.
  const unclosedFrom: Record<string, number> = {};

  while (cursor < xml.length && xml[cursor] !== '<') {
    if (xml[cursor] === '>' || (xml[cursor] === '/' && xml[cursor + 1] === '>')) {
      return { attrs, cursor, closed: true };
    }
    // Skips one character when no attribute starts here (whitespace included).
    cursor = readAttribute(xml, cursor, attrs, unclosedFrom);
  }

  return { attrs, cursor, closed: false };
}

/** Reads one `name="value"` at `cursor` into `attrs`; returns where to resume. */
function readAttribute(
  xml: string,
  cursor: number,
  attrs: Record<string, string>,
  unclosedFrom: Record<string, number>
): number {
  if (cursor >= xml.length || !ATTR_NAME_START.test(xml[cursor])) return cursor + 1;

  const nameStart = cursor;
  while (cursor < xml.length && ATTR_NAME_CHAR.test(xml[cursor])) cursor++;
  const name = xml.slice(nameStart, cursor);

  const quote = xml[cursor + 1];
  if (xml[cursor] !== '=' || (quote !== '"' && quote !== "'")) return cursor;

  const valueStart = cursor + 2;
  const known = unclosedFrom[quote];
  const valueEnd = known !== undefined && known <= valueStart ? -1 : xml.indexOf(quote, valueStart);
  if (valueEnd === -1) {
    unclosedFrom[quote] = Math.min(known ?? valueStart, valueStart);
    return valueStart;
  }

  attrs[name] = decodeXmlEntities(xml.slice(valueStart, valueEnd));
  return valueEnd + 1;
}
