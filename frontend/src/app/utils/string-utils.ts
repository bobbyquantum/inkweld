/**
 * Strip trailing slash characters from a string.
 * Non-regex implementation to avoid SonarCloud S5852 (ReDoS) false positives.
 */
export function stripTrailingSlashes(s: string): string {
  let end = s.length;
  while (end > 0 && s[end - 1] === '/') end--;
  return end < s.length ? s.substring(0, end) : s;
}

/**
 * Trim leading and trailing hyphens from a string.
 * Non-regex implementation to avoid SonarCloud S5852 false positives on `/^-+|-+$/g`.
 */
export function trimHyphens(s: string): string {
  let start = 0,
    end = s.length;
  while (start < end && s[start] === '-') start++;
  while (end > start && s[end - 1] === '-') end--;
  return s.substring(start, end);
}

/**
 * Letters of Latin-1 and Latin Extended-A that Unicode decomposition leaves
 * alone, so they would otherwise be dropped.
 */
const LETTER_FOLDS: Record<string, string> = {
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ı: 'i',
  ħ: 'h',
  ĸ: 'k',
  ŋ: 'n',
  ŧ: 't',
};

/**
 * Turn a title into a URL slug: lowercase ASCII letters and digits in
 * hyphen-separated words, at most `maxLength` characters. Accented letters
 * keep their base letter ("Café Müller" → "cafe-muller"), apostrophes are
 * dropped ("Ender's Game" → "enders-game") and anything else separates words.
 * Returns '' when nothing is left (a title in a non-Latin script, say), so
 * callers can fall back to a default.
 */
export function slugify(text: string, maxLength = 50): string {
  const ascii = text
    .toLowerCase()
    .replaceAll(/[ßæœøłđðþıħĸŋŧ]/g, letter => LETTER_FOLDS[letter])
    .normalize('NFKD')
    .replaceAll(/[\p{M}'’ʼ]/gu, '');
  const slug = trimHyphens(ascii.replaceAll(/[^a-z0-9]+/g, '-'));
  return trimHyphens(slug.slice(0, maxLength));
}

/**
 * Normalize a server URL typed by a user: trims it, drops trailing slashes and
 * adds a protocol when missing (http for localhost / 127.0.0.1, https for
 * everything else).
 */
export function normalizeServerUrl(url: string): string {
  const trimmed = stripTrailingSlashes(url.trim());
  if (!trimmed) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('localhost') || trimmed.startsWith('127.0.0.1')) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

/**
 * Shorten texts until they have at most `room` characters together. The
 * longest give way first, so that short ones stay whole.
 */
export function shortenLongest(
  texts: readonly string[],
  room: number
): string[] {
  const lengths = texts.map(text => text.length).sort((a, b) => a - b);
  let left = room;
  let longest = Infinity;
  for (const [index, length] of lengths.entries()) {
    const share = Math.floor(left / (lengths.length - index));
    if (length > share) {
      longest = share;
      break;
    }
    left -= length;
  }
  return texts.map(text =>
    text.length > longest ? cutAt(text, longest) : text
  );
}

/** The beginning of a text with "…" at its end, not in the middle of a sign. */
function cutAt(text: string, length: number): string {
  if (length < 1) return '';
  return `${text.slice(0, length - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
}
