/** Result of a successful {@link fuzzyMatch}. */
export interface FuzzyMatchResult {
  /** Indexes in the target of each matched query character. */
  positions: number[];
  /** Higher is better. */
  score: number;
}

const WORD_BOUNDARY_CHARS = new Set([' ', '/', '_', '-']);

function charMatchScore(
  target: string,
  index: number,
  prevMatchIndex: number
): number {
  let s = Math.max(0, 10 - index); // Prefer matches closer to start
  if (index === 0) {
    s += 10;
  } else if (WORD_BOUNDARY_CHARS.has(target[index - 1])) {
    s += 8;
  }
  if (prevMatchIndex !== -1 && index === prevMatchIndex + 1) {
    s += 5;
  }
  return s;
}

/**
 * Fuzzy match a query against a target string.
 *
 * Characters must appear in order (not necessarily consecutive). The score
 * prefers matches at word boundaries, consecutive matches and matches near the
 * start, with bonuses for exact and prefix matches. Matching is
 * case-insensitive; `query` should already be lowercased and trimmed.
 *
 * @returns Match positions and score, or null when the query does not match
 */
export function fuzzyMatch(
  target: string,
  query: string
): FuzzyMatchResult | null {
  const targetLower = target.toLowerCase();
  const positions: number[] = [];
  let score = 0;
  let targetIndex = 0;
  let prevMatchIndex = -1;

  for (const queryChar of query) {
    let found = false;

    while (targetIndex < targetLower.length) {
      if (targetLower[targetIndex] === queryChar) {
        positions.push(targetIndex);
        score += charMatchScore(target, targetIndex, prevMatchIndex);
        prevMatchIndex = targetIndex;
        targetIndex++;
        found = true;
        break;
      }
      targetIndex++;
    }

    if (!found) return null;
  }

  if (targetLower === query) {
    score += 100;
  } else if (targetLower.startsWith(query)) {
    score += 50;
  }

  return { positions, score };
}

/**
 * Wrap the matched characters of `text` in `<mark>` tags, grouping
 * consecutive matches. Every character is HTML-escaped, so the result is safe
 * to bind to `[innerHTML]`.
 */
export function highlightMatches(text: string, positions: number[]): string {
  const marked = new Set(positions);
  let html = '';
  let inMark = false;

  for (let i = 0; i < text.length; i++) {
    const isMatch = marked.has(i);
    if (isMatch && !inMark) {
      html += '<mark>';
      inMark = true;
    } else if (!isMatch && inMark) {
      html += '</mark>';
      inMark = false;
    }
    html += escapeHtml(text[i]);
  }

  if (inMark) {
    html += '</mark>';
  }
  return html;
}

/** Escape HTML special characters. */
export function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
