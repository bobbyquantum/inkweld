/** One for all comparisons: making a collator takes far longer than using it. */
const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

/**
 * Compare two names in reading order, for sorting lists that people read. A
 * number counts as one, so "Chapter 2" comes before "Chapter 10"; case and
 * accents make no difference.
 */
export function compareNames(a: string, b: string): number {
  return collator.compare(a, b);
}
