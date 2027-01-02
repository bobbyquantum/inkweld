/**
 * How the blocks of a document are laid out, read from what the editor notes
 * about them. Every generator asks here, or a book looks different in each of
 * its formats.
 */
import { type DocumentNode } from './document-node';

export type Alignment = 'left' | 'center' | 'right' | 'justify';

/** The indent of one step, in em. */
export const INDENT_STEP_EM = 2;
export const MAX_INDENT = 8;

export const MAX_HEADING = 6;

/** Pasted paragraphs may also have `start`, which is the book's own. */
const ALIGNMENTS = new Map<unknown, Alignment>([
  ['left', 'left'],
  ['center', 'center'],
  ['right', 'right'],
  ['end', 'right'],
  ['justify', 'justify'],
]);

/** How a block is set apart from the style of the book, if it is. */
export function alignmentOf({ attrs }: DocumentNode): Alignment | undefined {
  return ALIGNMENTS.get(attrs?.['align']);
}

/** By how many steps a block is moved in. */
export function indentOf({ attrs }: DocumentNode): number {
  const indent = Math.trunc(Number(attrs?.['indent']));
  return indent > 0 ? Math.min(indent, MAX_INDENT) : 0;
}

/** The level of a heading as one that there is. */
export function headingLevel(level: unknown): number {
  return Math.min(MAX_HEADING, Math.max(1, Math.trunc(Number(level)) || 1));
}

/** The number at which a list begins, if it isn't one. */
export function listStartOf({ attrs }: DocumentNode): number | undefined {
  const order = Math.trunc(Number(attrs?.['order'] ?? 1));
  return order >= 0 && order !== 1 ? order : undefined;
}

/**
 * The width that the writer gave a picture, in pixels. The corner handles note
 * it with its unit: `297px`.
 */
export function chosenWidth(width: unknown): number | undefined {
  const match = /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/.exec(String(width));
  return Number(match?.[1]) || undefined;
}
