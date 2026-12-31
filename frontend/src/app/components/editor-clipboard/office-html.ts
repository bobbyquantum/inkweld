/** An editor's comments: the marks in the text and the list below it. */
const COMMENTS =
  'a[href*="#_msocom_"], [style*="mso-special-character:comment" i], ' +
  '[style*="mso-element:comment-list" i]';

/** The line that Word draws above the notes. */
const LINE_ABOVE_NOTES =
  '[style*="mso-element:footnote-list" i] > :is(hr, br), ' +
  '[style*="mso-element:endnote-list" i] > :is(hr, br)';

/** Which list a paragraph belongs to, and how deep in it. */
const LIST_ITEM = /mso-list:\s*l\d+\s+level(\d+)(?:\s+lfo\d+)?/i;

const TYPED_MARK = '[style*="mso-list:ignore" i]';

/** "1.", "2)", "(3)", "1.2" */
const NUMBER = /^\(?\d+(?:\.\d+)*[.)]?$/;

/** "a.", "(b)", "iv." */
const LETTERS = /^\(?(?:[a-z]{1,2}|[ivxlcdm]+)[.)]$/i;

interface List {
  readonly element: HTMLElement;
  /** Which of Word's lists it is, and which level of it. */
  readonly id: string;
  readonly level: number;
}

/**
 * Take over from Word what its page shows as text. Comments and hidden text
 * stay behind. Word writes a list as paragraphs with the bullet or the number
 * typed in front: they become a list.
 */
export function cleanOfficeHtml(body: HTMLElement): void {
  remove(body, COMMENTS);
  remove(body, LINE_ABOVE_NOTES);
  remove(body, '[style*="mso-hide:all" i]');
  for (const tab of body.querySelectorAll('[style*="mso-tab-count" i]')) {
    tab.replaceWith(' ');
  }
  buildLists(body);
}

function remove(body: HTMLElement, selector: string): void {
  for (const element of body.querySelectorAll(selector)) element.remove();
}

function buildLists(body: HTMLElement): void {
  /** The list right before the next paragraph, and the open ones inside. */
  let open: List[] = [];
  for (const block of body.querySelectorAll('p, h1, h2, h3, h4, h5, h6')) {
    const place = LIST_ITEM.exec(block.getAttribute('style') ?? '');
    const typed = block.querySelector(TYPED_MARK);
    if (!place || !typed) continue;
    const mark = typed.textContent.replaceAll(/\s+/g, ' ').trim();
    const isNumbered = NUMBER.test(mark) || LETTERS.test(mark);
    // A bullet is a single sign. "Chapter 1" is a part of the text.
    if (block.localName !== 'p' || !(isNumbered || mark.length < 2)) {
      typed.replaceWith(mark && `${mark} `);
      continue;
    }
    typed.remove();
    if (block.previousElementSibling !== open[0]?.element) open = [];
    const [id, level] = place;
    open = listsFor(block, open, isNumbered ? 'ol' : 'ul', {
      id,
      level: Number(level),
      start: isNumbered ? placeOf(mark) : 1,
    });
    const item = body.ownerDocument.createElement('li');
    open.at(-1)!.element.append(item);
    item.append(block);
  }
}

/** The open lists, with the one that a paragraph belongs to as the last. */
function listsFor(
  block: Element,
  open: readonly List[],
  kind: 'ol' | 'ul',
  { id, level, start }: { id: string; level: number; start: number }
): List[] {
  const outer = open.filter(list => list.level < level);
  const same = open.find(list => list.id === id);
  if (same) return [...outer, same];
  const element = block.ownerDocument.createElement(kind);
  element.setAttribute('start', String(start));
  const item = outer.at(-1)?.element.lastElementChild;
  if (item) item.append(element);
  else block.before(element);
  return [...outer, { element, id, level }];
}

const ROMAN_DIGITS = new Map([
  ['i', 1],
  ['v', 5],
  ['x', 10],
]);

/** The place of an item in its list: 3 for "3.", "c)", "iii." and "1.3". */
function placeOf(mark: string): number {
  const digits = mark.match(/\d+/g)?.at(-1);
  if (digits) return Number(digits);
  const letters = mark.toLowerCase().replaceAll(/[^a-z]/g, '');
  // "i.", "v." and "x." are Roman numbers more often than letters.
  if (/^[ivx]+$/.test(letters)) return romanNumber(letters);
  return letters.length === 1 ? letters.codePointAt(0)! - 96 : 1;
}

function romanNumber(letters: string): number {
  const digits = Array.from(letters, letter => ROMAN_DIGITS.get(letter)!);
  // A smaller digit in front of a larger one is taken off: "iv" is 4.
  return digits.reduce(
    (sum, digit, at) => sum + (digit < digits[at + 1] ? -digit : digit),
    0
  );
}
