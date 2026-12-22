/**
 * Lossy XML → plain text extractor.
 *
 * Used for previews, search excerpts, and the deprecated `text` read
 * format on the MCP `get_document_content` tool. Block-level closing
 * tags become newlines; everything else is stripped. Not invertible.
 */

const BLOCK_CLOSING_TAGS = [
  '</paragraph>',
  '</heading>',
  '</blockquote>',
  '</listItem>',
  '</list_item>',
  '</codeBlock>',
  '</code_block>',
  '</parenthetical>',
  '</dialogue>',
  '</choice>',
  '</passage>',
];

/**
 * Position just after the tag that opens at `start`. A `>` inside a quoted
 * attribute value (`when="charm >= 3"`) does not end the tag. `lastQuote`
 * tells whether a quote is ever closed, so malformed input is scanned once.
 */
function tagEnd(xml: string, start: number, lastQuote: Record<string, number>): number {
  let pos = start + 1;
  while (pos < xml.length && xml[pos] !== '>') {
    const quote = xml[pos + 1];
    const isValue = xml[pos] === '=' && (quote === '"' || quote === "'");
    pos = isValue && lastQuote[quote] > pos + 1 ? xml.indexOf(quote, pos + 2) + 1 : pos + 1;
  }
  return pos + 1;
}

/**
 * Strip XML/HTML tags from a ProseMirror XML string and decode the most
 * common entities, returning a plain-text approximation suitable for
 * previews and search.
 *
 * Uses a single-pass scan (not regex) to avoid ReDoS on
 * adversarial input.
 */
export function xmlContentToText(xmlContent: string): string {
  let withNewlines = xmlContent;
  for (const tag of BLOCK_CLOSING_TAGS) {
    withNewlines = withNewlines.replaceAll(tag, '\n');
  }

  const lastQuote = {
    '"': withNewlines.lastIndexOf('"'),
    "'": withNewlines.lastIndexOf("'"),
  };
  let stripped = '';
  let pos = 0;
  while (pos < withNewlines.length) {
    const tag = withNewlines.indexOf('<', pos);
    if (tag === -1) {
      stripped += withNewlines.slice(pos);
      break;
    }
    stripped += withNewlines.slice(pos, tag);
    pos = tagEnd(withNewlines, tag, lastQuote);
  }

  // Decode named entities first, then `&amp;` last so that escaped
  // sequences like `&amp;lt;` round-trip to the literal `&lt;` rather
  // than being double-decoded into `<`.
  return stripped
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&')
    .trim();
}
