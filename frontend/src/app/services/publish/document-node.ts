import { ELEMENT_REF_NODE_NAME } from '@inkweld/prosemirror/schema';
import { type TextDirection } from '@utils/text-direction';

/** ProseMirror JSON, as `DocumentService.getDocumentContent` returns it. */
export interface DocumentNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: DocumentNode[];
  text?: string;
  marks?: DocumentMark[];
  /** Its direction, if `withDirections` found that what is around it differs. */
  dir?: TextDirection;
  /** The direction of its words, if they run against the block. */
  textDir?: TextDirection;
}

export interface DocumentMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export function isDocumentNode(value: unknown): value is DocumentNode {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** The blocks of a document, which comes as a node or as the list of them. */
export function blocksOf(content: unknown): DocumentNode[] {
  if (Array.isArray(content)) return content.filter(isDocumentNode);
  if (!isDocumentNode(content)) return [];
  return content.type === 'doc' ? (content.content ?? []) : [content];
}

/** Blocks and signs that show something without holding any text. */
const SHOWN_WITHOUT_TEXT = new Set<string | undefined>([
  'image',
  'horizontal_rule',
  'table',
  ELEMENT_REF_NODE_NAME,
]);

/** Whether a page shows anything of a node: not of an empty paragraph. */
export function isPrinted(node: DocumentNode): boolean {
  if (typeof node.text === 'string') return /\S/.test(node.text);
  return (
    SHOWN_WITHOUT_TEXT.has(node.type) || (node.content ?? []).some(isPrinted)
  );
}

/** Whether a node stands in a line of text, not on a line of its own. */
export function isInline(node: DocumentNode): boolean {
  return (
    node.type === 'text' ||
    node.type === 'hard_break' ||
    node.type === 'image' ||
    node.type === ELEMENT_REF_NODE_NAME
  );
}

/** A no-break space is no blank: a line that holds one keeps its height. */
export function isBlank(node: DocumentNode): boolean {
  return node.type === 'text' && /^[ \t\r\n]*$/.test(node.text ?? '');
}

/** The text of a node in one line, without its styles. */
export function plainTextOf(node: DocumentNode): string {
  return linesOf(node).replaceAll(/\s+/g, ' ').trim();
}

function linesOf(node: DocumentNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hard_break') return ' ';
  const name = node.attrs?.['displayText'];
  if (typeof name === 'string') return name;
  return (node.content ?? []).map(linesOf).join('');
}

/** Where the pictures of a document are, each once and in its order. */
export function pictureSourcesOf(blocks: readonly DocumentNode[]): Set<string> {
  const sources = new Set<string>();
  const collect = ({ type, attrs, content = [] }: DocumentNode) => {
    const src = type === 'image' ? attrs?.['src'] : undefined;
    if (typeof src === 'string' && src.trim()) sources.add(src);
    for (const child of content) collect(child);
  };
  for (const block of blocks) collect(block);
  return sources;
}

/** Marks as a comparable key, whatever order they are in. */
function marksKey(node: DocumentNode): string {
  return JSON.stringify(
    [...(node.marks ?? [])].sort((a, b) => a.type.localeCompare(b.type))
  );
}

/**
 * Join neighbouring texts that carry the same marks. Exporters write each text
 * on its own, so `(`, `not turning` and `)` would come out as three italic runs
 * (`*(**not turning**)*` in Markdown) instead of one.
 */
export function mergeTextRuns(nodes: readonly DocumentNode[]): DocumentNode[] {
  const out: DocumentNode[] = [];
  for (const node of nodes) {
    const last = out.at(-1);
    if (
      last?.type === 'text' &&
      node.type === 'text' &&
      marksKey(last) === marksKey(node)
    ) {
      out[out.length - 1] = {
        ...last,
        text: `${last.text ?? ''}${node.text ?? ''}`,
      };
    } else {
      out.push(node);
    }
  }
  return out;
}
