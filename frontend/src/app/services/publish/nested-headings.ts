/** Deepest heading level the document formats have. */
const MAX_HEADING_LEVEL = 6;

/** Level of the heading over a worldbuilding entry's tab, in every format. */
export const TAB_HEADING_LEVEL = 4;

type JsonNode = Record<string, unknown>;

/**
 * Move a document's headings below the heading it is published under, so the
 * text of a worldbuilding tab reads as part of that tab. The shallowest
 * heading lands on `baseLevel` and the rest keep their distance from it, down
 * to the deepest level there is.
 *
 * @param content ProseMirror JSON, as `DocumentService.getDocumentContent`
 *   returns it. It is not changed.
 */
export function nestHeadings(content: unknown, baseLevel: number): unknown {
  const levels: number[] = [];
  collectHeadingLevels(content, levels);
  if (levels.length === 0) return content;
  const shift = baseLevel - Math.min(...levels);
  return shift === 0 ? content : shiftHeadings(content, shift);
}

function isNode(value: unknown): value is JsonNode {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** The level of a heading node, or null for any other node. */
function headingLevel(node: JsonNode): number | null {
  if (node['type'] !== 'heading') return null;
  const level = Number((node['attrs'] as JsonNode | undefined)?.['level']);
  return Number.isInteger(level) && level > 0 ? level : 1;
}

function collectHeadingLevels(value: unknown, out: number[]): void {
  if (Array.isArray(value)) {
    for (const child of value) collectHeadingLevels(child, out);
  } else if (isNode(value)) {
    const level = headingLevel(value);
    if (level !== null) out.push(level);
    collectHeadingLevels(value['content'], out);
  }
}

function shiftHeadings(value: unknown, shift: number): unknown {
  if (Array.isArray(value)) {
    return value.map(child => shiftHeadings(child, shift));
  }
  if (!isNode(value)) return value;
  const node = { ...value };
  const level = headingLevel(value);
  if (level !== null) {
    node['attrs'] = {
      ...(value['attrs'] as JsonNode | undefined),
      level: Math.min(MAX_HEADING_LEVEL, Math.max(1, level + shift)),
    };
  }
  if ('content' in value) {
    node['content'] = shiftHeadings(value['content'], shift);
  }
  return node;
}
