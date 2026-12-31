/**
 * Inkweld XML → plain text, and the words in it.
 *
 * Used for the headings of an outline, for search excerpts and for the `text`
 * format of the `get_document_content` tools. Formatting, comments and
 * pictures are left out, so there is no way back to a document.
 */
import { type AstElement, type AstNode, parseXmlToAst } from './ast';
import { BLOCK_NODE_NAMES } from './tags';

/**
 * A document in plain text: each paragraph on a line of its own, mentioned
 * elements by their names, and who speaks in front of a line of a
 * conversation.
 */
export function xmlContentToText(xmlContent: string): string {
  return textOf(parseXmlToAst(xmlContent), speakerCue).trim();
}

/**
 * The words of a document, as many as the editor's status bar shows. Who
 * speaks in a conversation doesn't count there.
 */
export function countXmlWords(xmlContent: string): number {
  return textOf(parseXmlToAst(xmlContent), () => '')
    .split(/\s+/)
    .filter(Boolean).length;
}

/** How a script marks somebody who is heard and not seen. */
const SPEECH_EXTENSION_LABELS = new Map<unknown, string>([
  ['os', ' (O.S.)'],
  ['vo', ' (V.O.)'],
]);

/**
 * What stands behind the speaker's name in front of a line, by the `extension`
 * of its `<speech>`. Nothing for an ordinary line.
 */
export function speechExtensionLabel(extension: unknown): string {
  return SPEECH_EXTENSION_LABELS.get(extension) ?? '';
}

/** What a line of a conversation begins with. */
type Cue = (speech: AstElement) => string;

function speakerCue({ attrs }: AstElement): string {
  const name = stringIn(attrs['speakerName']).trim() || 'Unknown';
  return `${name}${speechExtensionLabel(attrs['extension'])}: `;
}

function textOf(nodes: readonly AstNode[], cue: Cue): string {
  return nodes.map((node) => textOfNode(node, cue)).join('');
}

function textOfNode(node: AstNode, cue: Cue): string {
  if (node.type === 'text') return node.text;
  switch (node.name) {
    case 'hard_break':
      return '\n';
    case 'elementRef':
      return stringIn(node.attrs['displayText']);
    case 'speech':
      return `${cue(node)}${speechText(node, cue)}\n`;
    default: {
      const text = textOf(node.children, cue);
      const endsLine = BLOCK_NODE_NAMES.has(node.name) && !text.endsWith('\n');
      return endsLine ? `${text}\n` : text;
    }
  }
}

/** What is said, after a direction in brackets such as "(softly)". */
function speechText(speech: AstElement, cue: Cue): string {
  return speech.children
    .map((part) => {
      const text = textOfNode(part, cue).trim();
      const isDirection = part.type === 'element' && part.name === 'parenthetical';
      return isDirection && text ? `(${text})` : text;
    })
    .filter(Boolean)
    .join(' ');
}

function stringIn(attribute: unknown): string {
  return typeof attribute === 'string' ? attribute : '';
}
