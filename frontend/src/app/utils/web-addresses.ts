/** A piece of a text: a web address with where it leads, or what is between. */
export interface TextPiece {
  readonly text: string;
  readonly href?: string;
}

/**
 * Where a web address begins, and everything after it that can be a part of
 * it. Only what is written as an address counts: "9 p.m.", "3.50" and "J.K."
 * have a dot between letters too.
 */
const ADDRESS =
  /\b(?:https?:\/\/|www\.(?=[\p{L}\p{N}-]+\.))[\p{L}\p{N}][^\s<>"“”„«»‹›「」『』（）【】]*/giu;

/** Signs of the sentence around an address, when they stand at its end. */
const SENTENCE_SIGNS = new Set(".,;:!?'‘’…*、。，；：！？");

const BRACKETS = new Map([
  [')', '('],
  [']', '['],
  ['}', '{'],
]);

/** Whether a text can hold a web address, asked before it is searched. */
export function mayHoldAddress(text: string): boolean {
  return /:\/\/|www\./i.test(text);
}

/** Cut a text into its web addresses and what stands between them. */
export function piecesOf(text: string): TextPiece[] {
  const pieces: TextPiece[] = [];
  let end = 0;
  for (const match of text.matchAll(ADDRESS)) {
    const address = withoutSentence(match[0]);
    if (match.index > end) pieces.push({ text: text.slice(end, match.index) });
    pieces.push({ text: address, href: withProtocol(address) });
    end = match.index + address.length;
  }
  if (end < text.length) pieces.push({ text: text.slice(end) });
  return pieces;
}

/**
 * An address without the end of the sentence it stands in: full stops, commas
 * and quotation marks, and brackets that were opened before the address.
 */
function withoutSentence(address: string): string {
  const open = new Map<string, number>();
  for (const [closing, opening] of BRACKETS) {
    open.set(closing, count(address, opening) - count(address, closing));
  }
  let end = address.length;
  for (; end > 0; end--) {
    const last = address[end - 1];
    const balance = open.get(last);
    if (balance !== undefined && balance < 0) open.set(last, balance + 1);
    else if (!SENTENCE_SIGNS.has(last)) break;
  }
  return address.slice(0, end);
}

function count(text: string, sign: string): number {
  return text.split(sign).length - 1;
}

/** Without https:// a browser takes a web address for a file. */
function withProtocol(address: string): string {
  return /^www\./i.test(address) ? `https://${address}` : address;
}

/** A web address typed without its protocol, such as `example.com/page`. */
const BARE_DOMAIN = /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+(:\d+)?([/?#]\S*)?$/u;

/** An email address without `mailto:`. Its domain is checked separately. */
const BARE_EMAIL = /^[^\s@:/]+@([^\s@:/]+)$/;

/** The address that a person typed for a link, with the protocol it lacks. */
export function typedHref(typed: string | null | undefined): string {
  const href = (typed ?? '').trim();
  if (BARE_DOMAIN.test(href)) return `https://${href}`;
  const emailDomain = BARE_EMAIL.exec(href)?.[1];
  if (emailDomain && BARE_DOMAIN.test(emailDomain)) return `mailto:${href}`;
  return href;
}

/** The web, a mail or a phone. */
const ELSEWHERE = /^(?:https?:\/\/|mailto:|tel:)/i;

/** A place on the same page or website. */
const NEARBY = /^(?:#|\/|\.{1,2}\/)/;

/**
 * Where a stored link leads, or null when nobody should or can follow it: a
 * script, a file on somebody's computer, or a word such as "p.m." that earlier
 * versions took for an address when it was pasted.
 */
export function linkTarget(href: unknown): string | null {
  if (typeof href !== 'string') return null;
  const target = withProtocol(href.trim());
  return ELSEWHERE.test(target) || NEARBY.test(target) ? target : null;
}

/** The same for a text that has left its page or website, as in a PDF. */
export function distantTarget(href: unknown): string | null {
  const target = linkTarget(href);
  return target && ELSEWHERE.test(target) ? target : null;
}

/** What may not stand in an address as it is. */
const FOREIGN_SIGNS = /[\s"<>[\\\]^`{|}]|%(?![\da-f]{2})/gi;

/** Whom an address calls. */
const CALLED = /^(?:https?:\/\/[^/?#\\]*|mailto:|tel:)/i;

/**
 * The same for an e-book. Browsers open "a.org/100%" and "a.org/?q=[1]" all the
 * same, but a shop refuses a whole book for one address with a sign that isn't
 * allowed in it. So such signs are written as their codes, and an address that
 * no browser can open isn't a link.
 */
export function strictTarget(href: unknown): string | null {
  const target = distantTarget(href);
  if (!target || !URL.canParse(target)) return null;
  const called = CALLED.exec(target)?.[0] ?? '';
  // What it asks there, and a place on that page
  const [asked, ...place] = target.slice(called.length).split('#');
  const isWebsite = called.includes('/');
  if (!isWebsite && !asked) return null;
  // The spaces between the groups of a phone number are for its readers.
  const isPhone = /^tel:/i.test(called);
  const path = isPhone ? asked.replaceAll(/\s+/g, '-') : asked;
  const fragment = place.length > 0 ? `#${place.join('%23')}` : '';
  return (
    called + `${path}${fragment}`.replaceAll(FOREIGN_SIGNS, encodeURIComponent)
  );
}
