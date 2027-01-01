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
 */
import {
  DIALOGUE_NODE_NAME,
  PARENTHETICAL_NODE_NAME,
  SPEECH_NODE_NAME,
} from '@inkweld/prosemirror/schema';
import { speechExtensionLabel } from '@inkweld/prosemirror/xml';

import {
  type DocumentNode,
  isDocumentNode,
  mergeTextRuns,
} from './document-node';

/** Look up a linked speaker's current name (e.g. after a rename). */
export type SpeakerNameResolver = (elementId: string) => string | undefined;

function text(value: string, mark?: string): DocumentNode {
  const node: DocumentNode = { type: 'text', text: value };
  if (mark) node.marks = [{ type: mark }];
  return node;
}

/** Add `mark` to every text node in `nodes` that does not already carry it. */
function withMark(nodes: DocumentNode[], mark: string): DocumentNode[] {
  return nodes.map(node => {
    if (node.type !== 'text') return node;
    const marks = node.marks ?? [];
    if (marks.some(m => m.type === mark)) return node;
    return { ...node, marks: [...marks, { type: mark }] };
  });
}

function speechToParagraph(
  speech: DocumentNode,
  resolveName?: SpeakerNameResolver
): DocumentNode {
  const attrs = speech.attrs ?? {};
  const id = typeof attrs['speakerId'] === 'string' ? attrs['speakerId'] : '';
  const stored =
    typeof attrs['speakerName'] === 'string' ? attrs['speakerName'] : '';
  const name = (id && resolveName?.(id)) || stored.trim() || 'Unknown';
  const extension = speechExtensionLabel(attrs['extension']);

  const content: DocumentNode[] = [text(`${name}${extension}:`, 'strong')];
  for (const child of speech.content ?? []) {
    const inline = (child.content ?? []).filter(isDocumentNode);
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

/**
 * Return `content` with every `speech` node replaced by a paragraph. Works
 * on a node, an array of nodes, or anything else (returned unchanged).
 * Inputs are never mutated.
 */
export function flattenConversation(
  content: unknown,
  resolveName?: SpeakerNameResolver
): unknown {
  if (Array.isArray(content)) {
    return content.map(node => flattenConversation(node, resolveName));
  }
  if (!isDocumentNode(content)) return content;
  if (content.type === SPEECH_NODE_NAME) {
    return speechToParagraph(content, resolveName);
  }
  if (!Array.isArray(content.content)) return content;
  return {
    ...content,
    content: content.content.map(
      node => flattenConversation(node, resolveName) as DocumentNode
    ),
  };
}
