/**
 * Lightweight XML → AST parser for the Inkweld ProseMirror XML subset.
 *
 * Unlike `../xml/parser.ts` this does NOT depend on Yjs — it produces a
 * plain JavaScript AST so that conversion layers (markdown, HTML, …)
 * can run in environments without a Y.Doc constructed (e.g. server-side
 * read paths in MCP tools).
 *
 * Mark handling
 * -------------
 * Mark tags (`<strong>`, `<em>`, `<a>`, `<span data-mark="...">`)
 * collapse into formatting attributes on text runs, mirroring the
 * behaviour of the canonical Yjs parser. Marks accumulated by parent
 * mark wrappers propagate into all descendants — the same fix applied
 * to the Yjs parser to avoid silently dropping marks.
 */
import { decodeXmlEntities, skipTopLevelWhitespace } from './entities';
import {
  assertClosingTag,
  isBlankLineBreak,
  matchClosingTag,
  matchOpeningTag,
  parseAttributes,
  skipComment,
  skipXmlDeclaration,
  textEnd,
} from './scan';
import { NODE_TAG_ALIASES, TAG_TO_MARK } from './tags';
import { typedMarkAttrs, typedNodeAttrs } from './typed-attrs';

/** Mark map: `{ markName: markAttrs }`. */
export type MarkMap = Record<string, Record<string, unknown>>;

/** A formatted text run inside an element's children. */
export interface AstText {
  type: 'text';
  text: string;
  marks?: MarkMap;
}

/** A structural element with attributes and children. */
export interface AstElement {
  type: 'element';
  name: string;
  attrs: Record<string, unknown>;
  children: AstNode[];
}

export type AstNode = AstText | AstElement;

/**
 * Parse a ProseMirror XML string into a plain JS AST. Returns the
 * top-level child sequence (typically a list of block nodes).
 */
export function parseXmlToAst(xmlString: string): AstNode[] {
  if (!xmlString.trim()) return [];
  const out: AstNode[] = [];
  let pos = skipXmlDeclaration(xmlString);
  while (pos < xmlString.length) {
    pos = skipTopLevelWhitespace(xmlString, pos);
    if (pos >= xmlString.length) break;
    const result = parseAstNode(xmlString, pos, {});
    for (const node of result.nodes) out.push(node);
    pos = result.pos;
  }
  return out;
}

interface ParseResult {
  nodes: AstNode[];
  pos: number;
}

/** Parse the node at `pos`. Always moves past it, so no input is dropped. */
function parseAstNode(xml: string, pos: number, marks: MarkMap): ParseResult {
  if (xml.startsWith('<!--', pos)) return { nodes: [], pos: skipComment(xml, pos) };

  // parseChildren handles the closing tags of open elements.
  const closing = matchClosingTag(xml, pos);
  if (closing) throw new Error(`Unexpected closing tag </${closing.name}> at offset ${pos}`);

  return parseAstElement(xml, pos, marks) ?? parseAstText(xml, pos, textEnd(xml, pos), marks);
}

function parseAstText(xml: string, pos: number, end: number, marks: MarkMap): ParseResult {
  const text = decodeXmlEntities(xml.slice(pos, end));
  if (isBlankLineBreak(text)) return { nodes: [], pos: end };
  const node: AstText = { type: 'text', text };
  if (Object.keys(marks).length > 0) node.marks = { ...marks };
  return { nodes: [node], pos: end };
}

/** Parse the element at `pos`, or return null when no opening tag starts there. */
function parseAstElement(xml: string, pos: number, marks: MarkMap): ParseResult | null {
  const tag = matchOpeningTag(xml, pos);
  if (!tag) return null;

  const rawTagName = tag.name;
  const lowerTagName = rawTagName.toLowerCase();

  const { attrs: rawAttrs, cursor: afterAttrs, closed } = parseAttributes(xml, tag.end);
  // Not a tag after all ("x <y and more"): keep what was read as text.
  if (!closed) return parseAstText(xml, pos, afterAttrs, marks);
  let cursor = afterAttrs;

  // Generic mark <span data-mark="...">
  if (lowerTagName === 'span' && typeof rawAttrs['data-mark'] === 'string') {
    return parseGenericMark(xml, cursor, rawAttrs, marks);
  }

  // Known mark tag
  const markName = TAG_TO_MARK[lowerTagName];
  if (markName) {
    return parseKnownMark(xml, cursor, lowerTagName, markName, rawAttrs, marks);
  }

  // Structural element
  const tagName = NODE_TAG_ALIASES[lowerTagName] ?? rawTagName;
  const parsedAttrs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawAttrs)) {
    parsedAttrs[k] = parseAttrValue(v);
  }

  const selfClosing = xml[cursor] === '/' && xml[cursor + 1] === '>';
  if (selfClosing) {
    cursor += 2;
    return {
      nodes: [{ type: 'element', name: tagName, attrs: typedNodeAttrs(tagName, parsedAttrs), children: [] }],
      pos: cursor,
    };
  }
  if (xml[cursor] === '>') cursor++;

  const { children, cursor: afterChildren } = parseChildren(xml, cursor, rawTagName, marks);
  return {
    nodes: [{ type: 'element', name: tagName, attrs: typedNodeAttrs(tagName, parsedAttrs), children }],
    pos: afterChildren,
  };
}

function parseKnownMark(
  xml: string,
  cursor: number,
  rawTagName: string,
  markName: string,
  attrs: Record<string, string>,
  marks: MarkMap
): ParseResult {
  const markValue: Record<string, unknown> =
    rawTagName === 'a' || markName === 'link'
      ? { href: attrs['href'] || '', ...(attrs['title'] ? { title: attrs['title'] } : {}) }
      : {};
  const newMarks: MarkMap = { ...marks, [markName]: markValue };

  if (xml[cursor] === '/' && xml[cursor + 1] === '>') {
    return { nodes: [], pos: cursor + 2 };
  }
  if (xml[cursor] === '>') cursor++;

  const { children, cursor: afterChildren } = parseChildren(xml, cursor, rawTagName, newMarks);
  return { nodes: children, pos: afterChildren };
}

function parseGenericMark(
  xml: string,
  cursor: number,
  attrs: Record<string, string>,
  marks: MarkMap
): ParseResult {
  const markName = attrs['data-mark'];
  const markAttrs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'data-mark') continue;
    markAttrs[k] = parseAttrValue(v);
  }
  const newMarks: MarkMap = { ...marks, [markName]: typedMarkAttrs(markName, markAttrs) };

  if (xml[cursor] === '/' && xml[cursor + 1] === '>') {
    return { nodes: [], pos: cursor + 2 };
  }
  if (xml[cursor] === '>') cursor++;

  const { children, cursor: afterChildren } = parseChildren(xml, cursor, 'span', newMarks);
  return { nodes: children, pos: afterChildren };
}

function parseChildren(
  xml: string,
  start: number,
  rawTagName: string,
  marks: MarkMap
): { children: AstNode[]; cursor: number } {
  const children: AstNode[] = [];
  let cursor = start;

  while (cursor < xml.length) {
    const closing = matchClosingTag(xml, cursor);
    if (closing) {
      assertClosingTag(closing.name, rawTagName, cursor);
      cursor = closing.end;
      break;
    }
    const result = parseAstNode(xml, cursor, marks);
    for (const n of result.nodes) children.push(n);
    cursor = result.pos;
  }

  return { children, cursor };
}

/**
 * Parse an XML attribute value. Only JSON objects and arrays are
 * unmarshalled; numeric- or boolean-looking strings round-trip as raw
 * strings to avoid corrupting identifiers like `elementId="123"`.
 */
export function parseAttrValue(value: string): unknown {
  if (value.startsWith('{') || value.startsWith('[')) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}
