/**
 * Publishing support for conversations.
 *
 * The exporters (HTML, EPUB, Markdown, PDF) only know prose nodes. Rather
 * than teach each of them about `speech`, every conversation line is
 * rewritten as an ordinary paragraph before rendering:
 *
 *   **Mara:** *(not turning)* Then fix it. You said you would.
 *
 * so a conversation publishes like a script in a novel's typesetting, and
 * every existing output path (marks, element references, typography)
 * keeps working on its contents.
 *
 * In a chapter of a visual novel, neighbouring choices become one bullet
 * list, a passage becomes a small heading with its title, and the steps in
 * between, which have no words, are left out.
 */
import {
  CHOICE_NODE_NAME,
  DIALOGUE_NODE_NAME,
  PARENTHETICAL_NODE_NAME,
  PASSAGE_NODE_NAME,
  SPEECH_NODE_NAME,
  STORY_STEP_NODE_NAME,
} from '@inkweld/prosemirror/schema';

/** ProseMirror JSON as returned by `DocumentService.getDocumentContent`. */
interface JsonNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  [key: string]: unknown;
}

/** Look up a linked speaker's current name (e.g. after a rename). */
export type SpeakerNameResolver = (elementId: string) => string | undefined;

const EXTENSION_LABELS: Record<string, string> = {
  os: ' (O.S.)',
  vo: ' (V.O.)',
};

function isNode(value: unknown): value is JsonNode {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function text(value: string, mark?: string): JsonNode {
  const node: JsonNode = { type: 'text', text: value };
  if (mark) node.marks = [{ type: mark }];
  return node;
}

/** Add `mark` to every text node in `nodes` that does not already carry it. */
function withMark(nodes: JsonNode[], mark: string): JsonNode[] {
  return nodes.map(node => {
    if (node.type !== 'text') return node;
    const marks = node.marks ?? [];
    if (marks.some(m => m.type === mark)) return node;
    return { ...node, marks: [...marks, { type: mark }] };
  });
}

/** Marks as a comparable key (order-independent). */
function marksKey(node: JsonNode): string {
  return JSON.stringify(
    [...(node.marks ?? [])].sort((a, b) => a.type.localeCompare(b.type))
  );
}

/**
 * Merge neighbouring text nodes that carry the same marks. Exporters wrap
 * each text node in its own emphasis, so `(`, `not turning` and `)` would
 * otherwise come out as three italic runs (`*(**not turning**)*` in
 * Markdown) instead of one.
 */
function mergeTextRuns(nodes: JsonNode[]): JsonNode[] {
  const out: JsonNode[] = [];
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

function speechToParagraph(
  speech: JsonNode,
  resolveName?: SpeakerNameResolver
): JsonNode {
  const attrs = speech.attrs ?? {};
  const id = typeof attrs['speakerId'] === 'string' ? attrs['speakerId'] : '';
  const stored =
    typeof attrs['speakerName'] === 'string' ? attrs['speakerName'] : '';
  const name = (id && resolveName?.(id)) || stored.trim() || 'Unknown';
  const extension =
    EXTENSION_LABELS[
      typeof attrs['extension'] === 'string' ? attrs['extension'] : ''
    ] ?? '';

  const content: JsonNode[] = [text(`${name}${extension}:`, 'strong')];
  for (const child of speech.content ?? []) {
    const inline = (child.content ?? []).filter(isNode);
    if (inline.length === 0) continue;
    content.push(text(' '));
    if (child.type === PARENTHETICAL_NODE_NAME) {
      content.push(text('(', 'em'), ...withMark(inline, 'em'), text(')', 'em'));
    } else if (child.type === DIALOGUE_NODE_NAME) {
      content.push(...inline);
    }
  }
  return { type: 'paragraph', content: mergeTextRuns(content) };
}

/** Heading level of a passage's title: below chapter and scene titles. */
const PASSAGE_HEADING_LEVEL = 3;

/** Blocks as the exporters know them, for the children of any node. */
/** What a block other than a choice becomes: nothing or one node. */
function flattenBlock(
  node: unknown,
  resolveName?: SpeakerNameResolver
): unknown[] {
  const type = isNode(node) ? node.type : undefined;
  if (type === STORY_STEP_NODE_NAME) return [];
  if (type !== PASSAGE_NODE_NAME) {
    return [flattenConversation(node, resolveName)];
  }
  const content = (node as JsonNode).content ?? [];
  if (content.length === 0) return [];
  const attrs = { level: PASSAGE_HEADING_LEVEL };
  return [{ type: 'heading', attrs, content }];
}

function flattenBlocks(
  nodes: unknown[],
  resolveName?: SpeakerNameResolver
): unknown[] {
  const out: unknown[] = [];
  /** Items of the list that the choice before this one is in. */
  let menu: JsonNode[] | null = null;
  for (const node of nodes) {
    if (!isNode(node) || node.type !== CHOICE_NODE_NAME) {
      menu = null;
      out.push(...flattenBlock(node, resolveName));
      continue;
    }
    const content = node.content ?? [];
    if (content.length === 0) continue;
    if (!menu) {
      menu = [];
      out.push({ type: 'bullet_list', content: menu });
    }
    menu.push({
      type: 'list_item',
      content: [{ type: 'paragraph', content }],
    });
  }
  return out;
}

/**
 * Return `content` with every `speech` and story block replaced by prose
 * nodes. Works on a document node, an array of blocks, or anything else
 * (returned unchanged). Inputs are never mutated.
 */
export function flattenConversation(
  content: unknown,
  resolveName?: SpeakerNameResolver
): unknown {
  if (Array.isArray(content)) return flattenBlocks(content, resolveName);
  if (!isNode(content)) return content;
  if (content.type === SPEECH_NODE_NAME) {
    return speechToParagraph(content, resolveName);
  }
  if (!Array.isArray(content.content)) return content;
  return { ...content, content: flattenBlocks(content.content, resolveName) };
}
