/**
 * Checks Inkweld XML from outside the app against what the editor can hold.
 *
 * The parser accepts any tag, but the editor doesn't: y-prosemirror deletes a
 * node its schema refuses from the document, and loose text at the top level
 * keeps the document from opening at all. So text that an assistant sends is
 * refused with an explanation instead of being stored.
 *
 * The tables restate the editor's schema, which only the frontend can build.
 * `extended-schema.spec.ts` there fails when the two differ.
 */
import { parseXmlToAst, type AstNode } from './ast';
import { schemaMarkName } from './typed-attrs';

const INLINE = ['text', 'hard_break', 'image', 'elementRef'] as const;
const BLOCKS = [
  'paragraph',
  'blockquote',
  'horizontal_rule',
  'heading',
  'code_block',
  'ordered_list',
  'bullet_list',
  'table',
  'speech',
] as const;

/** Every node of the editor, with the nodes it can hold. */
export const NODE_CHILDREN: Readonly<Record<string, readonly string[]>> = {
  doc: BLOCKS,
  paragraph: INLINE,
  heading: INLINE,
  blockquote: BLOCKS,
  code_block: ['text'],
  ordered_list: ['list_item'],
  bullet_list: ['list_item'],
  list_item: BLOCKS,
  table: ['table_row'],
  table_row: ['table_cell', 'table_header'],
  table_cell: ['paragraph'],
  table_header: ['paragraph'],
  speech: ['dialogue', 'parenthetical'],
  parenthetical: INLINE,
  dialogue: INLINE,
  text: [],
  hard_break: [],
  image: [],
  elementRef: [],
  horizontal_rule: [],
};

/** The nodes that the editor refuses when they hold nothing. */
export const NODES_WITH_REQUIRED_CONTENT: ReadonlySet<string> = new Set([
  'blockquote',
  'ordered_list',
  'bullet_list',
  'list_item',
  'table',
  'table_cell',
  'table_header',
  'speech',
]);

/** Every mark of the editor. */
export const MARK_NAMES: ReadonlySet<string> = new Set([
  'link',
  'em',
  'strong',
  'code',
  'u',
  's',
  'text_color',
  'text_background_color',
  'sup',
  'sub',
  'comment',
  'auto_review',
]);

/**
 * Why the editor could not show `xml`, for the assistant that sent it, or
 * `null` when it can.
 */
export function describeUnreadableXml(xml: string): string | null {
  let nodes: AstNode[];
  try {
    nodes = parseXmlToAst(xml);
  } catch (error) {
    return `could not parse content: ${error instanceof Error ? error.message : String(error)}`;
  }
  return findProblem(nodes, 'doc');
}

function findProblem(nodes: AstNode[], parent: string): string | null {
  for (const node of nodes) {
    const problem = nodeProblem(node, parent);
    if (problem) return problem;
  }
  return null;
}

function nodeProblem(node: AstNode, parent: string): string | null {
  if (node.type === 'text') return textProblem(Object.keys(node.marks ?? {}), parent);

  const { name, children } = node;
  if (!Object.hasOwn(NODE_CHILDREN, name) || name === 'doc' || name === 'text') {
    return `the editor has no <${name}>. For HTML or Markdown input, write Markdown and pass format "markdown"`;
  }
  if (!NODE_CHILDREN[parent].includes(name)) {
    return parent === 'doc'
      ? `content must be block nodes such as <paragraph>…</paragraph>; <${name}> can't stand on its own`
      : `<${parent}> can't hold <${name}>, only ${listTags(NODE_CHILDREN[parent])}`;
  }
  if (children.length === 0 && NODES_WITH_REQUIRED_CONTENT.has(name)) {
    return `<${name}> must not be empty; it needs at least a <${NODE_CHILDREN[name][0]}>`;
  }
  return findProblem(children, name);
}

function textProblem(marks: string[], parent: string): string | null {
  if (!NODE_CHILDREN[parent].includes('text')) {
    return parent === 'doc'
      ? 'content must be block nodes such as <paragraph>…</paragraph> or <heading level="2">…</heading>; wrap bare text in a <paragraph>, or pass format "markdown"'
      : `<${parent}> can't hold bare text, only ${listTags(NODE_CHILDREN[parent])}`;
  }
  const unknown = marks.find((mark) => !MARK_NAMES.has(schemaMarkName(mark)));
  return unknown === undefined ? null : `the editor has no mark "${unknown}"`;
}

function listTags(names: readonly string[]): string {
  return names.length === 0 ? 'nothing' : names.map((name) => `<${name}>`).join(', ');
}
