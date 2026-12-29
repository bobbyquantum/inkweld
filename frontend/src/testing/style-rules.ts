/**
 * Reads a style sheet of the publisher, which has one rule on each line, and
 * finds what its rules for exactly this selector say.
 */
export function styleRules(
  css: string | readonly string[]
): (selector: string) => string {
  const lines = [css].flat().join('\n').split('\n').filter(isRule);
  return selector =>
    lines
      .filter(line => selectorsOf(line).includes(selector))
      .map(line => line.slice(line.indexOf('{ ') + 2, line.lastIndexOf(' }')))
      .join(' ');
}

/** Every selector of a style sheet, without the rules for narrow windows. */
export function styleSelectors(css: string | readonly string[]): string[] {
  return [css]
    .flat()
    .join('\n')
    .split('\n')
    .filter(isRule)
    .flatMap(line => selectorsOf(line));
}

function isRule(line: string): boolean {
  return line.includes(' {') && !line.startsWith('@');
}

function selectorsOf(line: string): string[] {
  return line.split(' {')[0].split(', ');
}
