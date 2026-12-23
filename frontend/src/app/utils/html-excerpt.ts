/**
 * The first top-level blocks of an HTML fragment, up to about `maxChars` of
 * text. Blocks are never cut, and the first is always kept.
 */
export function htmlExcerpt(
  html: string,
  maxChars: number
): { html: string; truncated: boolean } {
  // An inert document: nothing in it loads or runs.
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  const blocks = [...body.children];
  let length = 0;
  let count = 0;
  while (count < blocks.length && (count === 0 || length < maxChars)) {
    length += blocks[count].textContent?.trim().length ?? 0;
    count++;
  }
  return {
    html: blocks
      .slice(0, count)
      .map(block => block.outerHTML)
      .join(''),
    truncated: count < blocks.length,
  };
}
