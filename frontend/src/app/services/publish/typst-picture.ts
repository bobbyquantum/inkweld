import { type PdfImageAsset } from './pdf-image-assets';
import { escapeTypst, typstString } from './typst-text';

export type PictureSide = 'left' | 'center' | 'right';

/** What a document notes about a picture. */
export interface PictureAttributes {
  alt?: unknown;
  /** Printed below the picture. */
  title?: unknown;
  /** Pixels, as `297` or `297px`, once the writer has pulled at a corner. */
  width?: unknown;
}

/** An inch has 96 pixels of a web page and 72 points of a printed one. */
const POINTS_PER_PIXEL = 0.75;

/** A picture up to this size, in points, stays in its line of text. */
const LINE_WIDTH = 100;
const LINE_HEIGHT = 32;

/** A picture as a block of its own, never wider than the text. */
export function typstPicture(
  asset: PdfImageAsset,
  attrs: PictureAttributes = {},
  { side, share }: { side?: PictureSide; share?: string } = {}
): string {
  const args = [typstString(asset.path)];
  const width = printedWidth(asset, attrs);
  if (width) args.push(`width: ${width}pt`);
  if (!chosenWidth(attrs)) args.push(`most: ${share ?? columnShare(asset)}`);
  if (side && side !== 'center') args.push(`side: ${side}`);
  args.push(...altArgument(attrs));
  if (hasText(attrs.title)) {
    args.push(`caption: [${escapeTypst(attrs.title)}]`);
  }
  return `#doc-picture(${args.join(', ')})`;
}

/** A picture in a line of text. The `;` keeps a bracket behind it out of it. */
export function typstLinePicture(
  asset: PdfImageAsset,
  attrs: PictureAttributes = {}
): string {
  const width = `width: ${printedWidth(asset, attrs)}pt`;
  const args = [typstString(asset.path), width, ...altArgument(attrs)];
  return `#box(image(${args.join(', ')}));`;
}

/** Whether a picture is no larger than a few words. */
export function fitsInLine(
  asset: PdfImageAsset,
  attrs: PictureAttributes = {}
): boolean {
  const width = printedWidth(asset, attrs);
  if (!width || !asset.width || !asset.height) return false;
  const height = (width * asset.height) / asset.width;
  return width <= LINE_WIDTH && height <= LINE_HEIGHT;
}

/**
 * The largest part of the column that a picture takes when nobody chose a
 * width. At the full width a tall picture would run past the end of the page,
 * so squares and portraits get less than landscapes. One that keeps its size
 * to itself, as some drawings do, is printed at this width.
 */
function columnShare({ width, height }: PdfImageAsset): string {
  if (!width || !height) return '80%';
  const ratio = width / height;
  if (ratio >= 1.2) return '100%';
  return ratio >= 0.9 ? '70%' : '55%';
}

/** In points: the width that the writer chose, or the picture's own. */
function printedWidth(
  asset: PdfImageAsset,
  attrs: PictureAttributes
): number | undefined {
  const pixels = chosenWidth(attrs) ?? asset.width;
  return pixels ? Number((pixels * POINTS_PER_PIXEL).toFixed(2)) : undefined;
}

function chosenWidth({ width }: PictureAttributes): number | undefined {
  const match = /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/.exec(String(width));
  return Number(match?.[1]) || undefined;
}

function altArgument({ alt }: PictureAttributes): string[] {
  return hasText(alt) ? [`alt: ${typstString(alt)}`] : [];
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}
