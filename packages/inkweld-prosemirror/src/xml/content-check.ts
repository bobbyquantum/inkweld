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
import { parseXmlToAst, type AstElement, type AstNode, type MarkMap } from './ast';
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
  'choice',
  'passage',
  'story_step',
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
  choice: INLINE,
  passage: INLINE,
  story_step: [],
  text: [],
  hard_break: [],
  image: [],
  elementRef: [],
  horizontal_rule: [],
};

/** The nodes that the editor refuses when they hold nothing. */
const NEEDS_CONTENT: ReadonlySet<string> = new Set([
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

const CONVERSATION_BLOCK = /<(?:speech|choice|passage|story_step)[\s/>]/;

/**
 * Why Markdown must not take the place of the text `xml`, for the assistant
 * that sent it, or `null` when it may.
 *
 * Markdown has no form for the blocks of a conversation: read as Markdown, a
 * choice is a list item without its target, and a story step is missing. An
 * assistant that wrote back what it read would delete them unseen.
 */
export function describeMarkdownLoss(xml: string): string | null {
  return CONVERSATION_BLOCK.test(xml)
    ? "Markdown can't replace this text: it holds speeches, choices, passages or story steps, which Markdown has no form for. Read it as XML and write it back as XML"
    : null;
}

function findProblem(nodes: AstNode[], parent: string): string | null {
  const problem = describeWrongChildren(
    parent,
    nodes.map((node) => (node.type === 'text' ? 'text' : node.name)),
  );
  if (problem) return problem;
  for (const node of nodes) {
    const inside =
      node.type === 'text'
        ? markProblem(node.marks ?? {}, parent)
        : (attrProblem(node) ?? findProblem(node.children, node.name));
    if (inside) return inside;
  }
  return null;
}

/**
 * Why the node `parent` can't hold these nodes, in this order, or `null` when
 * it can. The document itself may be empty: the editor adds a paragraph.
 */
export function describeWrongChildren(parent: string, children: string[]): string | null {
  const allowed = NODE_CHILDREN[parent];
  for (const name of children) {
    if (!allowed.includes(name)) return describeWrongChild(parent, name);
  }
  if (children.length === 0 && NEEDS_CONTENT.has(parent)) {
    return `<${parent}> must not be empty; it needs at least a <${allowed[0]}>`;
  }
  if (parent === 'list_item' && children[0] !== 'paragraph') {
    return `<list_item> must begin with a <paragraph>, which can be empty, before a <${children[0]}>`;
  }
  if (parent === 'speech' && !/^(parenthetical )?dialogue$/.test(children.join(' '))) {
    return '<speech> holds one <dialogue>, with at most one <parenthetical> before it; start a new <speech> with the same speaker after an aside';
  }
  return null;
}

function describeWrongChild(parent: string, name: string): string {
  const allowed = listTags(NODE_CHILDREN[parent]);
  if (name === 'text') {
    return parent === 'doc'
      ? 'content must be block nodes such as <paragraph>…</paragraph> or <heading level="2">…</heading>; wrap bare text in a <paragraph>, or pass format "markdown"'
      : `<${parent}> can't hold bare text, only ${allowed}`;
  }
  if (!Object.hasOwn(NODE_CHILDREN, name) || name === 'doc') {
    return `the editor has no <${name}>. For HTML or Markdown input, write Markdown and pass format "markdown"`;
  }
  return parent === 'doc'
    ? `content must be block nodes such as <paragraph>…</paragraph>; <${name}> can't stand on its own`
    : `<${parent}> can't hold <${name}>, only ${allowed}`;
}

function attrProblem({ name, attrs }: AstElement): string | null {
  return name === 'image' && attrs['src'] === undefined ? '<image> needs a src' : null;
}

function markProblem(marks: MarkMap, parent: string): string | null {
  const names = Object.keys(marks);
  if (parent === 'code_block' && names.length > 0) {
    return "<code_block> holds plain text; leave out the formatting in it";
  }
  const unknown = names.find((mark) => !MARK_NAMES.has(schemaMarkName(mark)));
  if (unknown !== undefined) return `the editor has no mark "${unknown}"`;
  const link = marks['link'];
  return link && link['href'] === undefined ? 'a link needs an href' : null;
}

function listTags(names: readonly string[]): string {
  return names.length === 0 ? 'nothing' : names.map((name) => `<${name}>`).join(', ');
}
