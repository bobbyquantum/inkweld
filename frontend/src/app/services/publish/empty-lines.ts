type JsonNode = Record<string, unknown>;

/** Blocks that set the text around them apart by themselves. */
const SET_TEXT_APART = new Set(['heading', 'horizontal_rule']);

/** So many empty lines between single paragraphs are a habit, not breaks. */
const A_HABIT = 5;

/**
 * Keep the empty lines that a writer leaves between two scenes. A paragraph
 * without content has no height in an e-book or on a web page, so the next
 * scene would follow like the next paragraph: such a paragraph gets a line
 * break of its own.
 *
 * Empty paragraphs stay without a height
 * - at the beginning and at the end of a text, where the editor leaves one
 *   behind that nobody typed,
 * - beside a heading or a scene break, which set the text apart already,
 * - in a text where nearly every paragraph is followed by an empty one. That is
 *   how its writer ends a paragraph, and the book's style has its own spacing
 *   for that.
 *
 * @param content ProseMirror JSON, as `DocumentService.getDocumentContent`
 *   returns it. It is not changed.
 */
export function keepEmptyLines(content: unknown): unknown {
  if (Array.isArray(content)) return keepLinesBetween(content);
  if (!isNode(content) || !Array.isArray(content['content'])) return content;
  return { ...content, content: keepLinesBetween(content['content']) };
}

function keepLinesBetween(blocks: readonly unknown[]): unknown[] {
  const kept = blocks.map(keepEmptyLines);
  const { empty, followed, spaced } = emptyLinesBetween(blocks);
  if (spaced >= A_HABIT && followed * 4 <= spaced) return kept;
  for (const index of empty) {
    kept[index] = {
      ...(kept[index] as JsonNode),
      content: [{ type: 'hard_break' }],
    };
  }
  return kept;
}

/**
 * Where the empty paragraphs between two blocks of text are, how many blocks
 * of text follow the one before them directly, and how many after empty lines.
 */
function emptyLinesBetween(blocks: readonly unknown[]): {
  empty: number[];
  followed: number;
  spaced: number;
} {
  const empty: number[] = [];
  let followed = 0;
  let spaced = 0;
  let before: unknown;
  let sinceThen: number[] = [];
  blocks.forEach((block, index) => {
    if (isEmptyParagraph(block)) {
      sinceThen.push(index);
      return;
    }
    if (isText(before) && isText(block)) {
      if (sinceThen.length > 0) spaced++;
      else followed++;
      empty.push(...sinceThen);
    }
    before = block;
    sinceThen = [];
  });
  return { empty, followed, spaced };
}

function isNode(value: unknown): value is JsonNode {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isText(block: unknown): boolean {
  return isNode(block) && !SET_TEXT_APART.has(block['type'] as string);
}

/** A paragraph that shows nothing: without content, or with blanks only. */
function isEmptyParagraph(block: unknown): boolean {
  if (!isNode(block) || block['type'] !== 'paragraph') return false;
  const content = (block['content'] ?? []) as unknown[];
  return content.every(
    child =>
      isNode(child) &&
      typeof child['text'] === 'string' &&
      /^[ \t\r\n]*$/.test(child['text'])
  );
}
