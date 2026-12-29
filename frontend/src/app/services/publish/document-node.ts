/** ProseMirror JSON, as `DocumentService.getDocumentContent` returns it. */
export interface DocumentNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: DocumentNode[];
  text?: string;
  marks?: DocumentMark[];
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
