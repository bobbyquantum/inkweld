/**
 * Prepares a canvas's images for the rasteriser, which can only read an image
 * embedded in the SVG and can only decode PNG, JPEG, GIF and SVG.
 */

import { mapSequential } from '@inkweld/async';
import {
  type CanvasImage,
  type CanvasObject,
  isMediaReference,
  type SvgImagePart,
} from '@inkweld/canvas';
import { mapWithConcurrency } from '../../utils/concurrency';
import { imageService, type PixelSize } from '../image.service';
import { logger } from '../logger.service';
import {
  type ImageProblem,
  MAX_RENDER_IMAGE_BYTES,
  type ReadImage,
  readRasterImage,
  type RenderView,
  TOO_LARGE,
} from './raster-image';
import { dataUri, readSvgSize } from './rasterise';

const imageLog = logger.child('CanvasRenderImages');

/** Project media, as the renderer can reach it. */
export interface CanvasMediaSource {
  /** The file at this name, or null when there is none. */
  read(filename: string): Promise<Uint8Array | null>;
  /** The name of the file with this media id and any extension, if any. */
  findByMediaId(mediaId: string): Promise<string | null>;
  /** The size of the file at this name, or null when that cannot be told. */
  sizeOf(filename: string): Promise<number | null>;
}

/** Beyond this a render could run out of memory on Workers. */
export const MAX_RENDER_TOTAL_IMAGE_BYTES = 40 * 1024 * 1024;

/**
 * How large a file may be where sharp can make the copy that the rasteriser
 * gets. The app saves a map with up to 4096 x 4096 pixels, and a painted one
 * takes about 25 MB as a PNG.
 */
export const MAX_COPIED_IMAGE_BYTES = 32 * 1024 * 1024;

/**
 * Eight images that each fill the largest render. The rasteriser holds all of
 * them decoded, at 4 bytes a pixel.
 */
export const MAX_RENDER_TOTAL_IMAGE_PIXELS = 32 * 1024 * 1024;

/**
 * About 85 photos of 12 megapixels, decoded to make smaller copies of them. One
 * photo is decoded again for each place that shows it at another size.
 */
export const MAX_RENDER_DECODED_PIXELS = 1024 * 1024 * 1024;

const READ_CONCURRENCY = 4;

const PAST_THE_BUDGET = 'is past what one render can hold';
const UNREADABLE = 'could not be read';

interface ImageFile {
  data: Buffer;
  svg: boolean;
}

function isSvg(filename: string): boolean {
  return /\.svg$/i.test(filename);
}

/** The media file a reference names, or null when it names nothing there. */
async function findFile(src: string, media: CanvasMediaSource): Promise<string | null> {
  if (src.startsWith('media://')) return src.substring('media://'.length);
  return media.findByMediaId(src.substring('media:'.length));
}

async function loadMediaFile(
  src: string,
  media: CanvasMediaSource,
  maxBytes: number
): Promise<ImageFile | ImageProblem> {
  // Anyone who can edit the project can store any reference, through the sync
  // socket as well as the tools, so a stored one must not reach outside it.
  if (!isMediaReference(src)) return { problem: 'is not a valid media reference' };
  let filename: string | null;
  let data: Uint8Array | null;
  try {
    filename = await findFile(src, media);
    // Before reading, as media can be far larger than a render will hold.
    const size = filename ? await media.sizeOf(filename) : null;
    if (size !== null && size > maxBytes) return TOO_LARGE;
    data = filename ? await media.read(filename) : null;
  } catch (error) {
    imageLog.warn(`Could not read canvas image ${src}`, { error });
    return { problem: UNREADABLE };
  }
  if (!filename || !data) return { problem: "is not in the project's media" };
  // The same bytes rather than a copy of them, which `Buffer.from(data)` makes.
  const file = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return { data: file, svg: isSvg(filename) };
}

function percentDecoded(body: string): Buffer | null {
  try {
    return Buffer.from(decodeURIComponent(body));
  } catch {
    return null;
  }
}

function readInlineFile(src: string, maxBytes: number): ImageFile | ImageProblem {
  const header = /^data:image\/(png|jpeg|gif|svg\+xml)(;[^,]*)?,/.exec(src);
  if (!header) return { problem: 'is an inline format that cannot be drawn here' };
  const body = src.substring(header[0].length);
  const svg = header[1] === 'svg+xml';

  // A stored image can be any length, so don't decode one that can't fit, going
  // by the fewest bytes each encoding could decode to.
  if (header[2]?.endsWith(';base64')) {
    const fewestBytes = body.replaceAll(/\s/g, '').length * 0.75 - 2;
    if (fewestBytes > maxBytes) return TOO_LARGE;
    return { data: Buffer.from(body, 'base64'), svg };
  }
  if (body.length / 3 > maxBytes) return TOO_LARGE;
  const data = percentDecoded(body);
  return data ? { data, svg } : { problem: 'cannot be read' };
}

function loadFile(
  src: string,
  media: CanvasMediaSource,
  maxBytes: number
): Promise<ImageFile | ImageProblem> | ImageFile | ImageProblem {
  if (src.startsWith('media:')) return loadMediaFile(src, media, maxBytes);
  if (src.startsWith('data:')) return readInlineFile(src, maxBytes);
  // The server fetches nothing on a canvas's say-so: that would let anyone
  // with edit access make it request any address it can reach.
  return { problem: 'is an external URL, which the server does not fetch' };
}

function readSvgImage(data: Buffer): ReadImage | ImageProblem {
  const size = readSvgSize(data);
  if (!size) return { problem: 'is not an SVG that can be read' };
  // Its pixels need no counting: resvg draws no image inside an embedded SVG.
  const copy = { href: dataUri('image/svg+xml', data), bytes: data.byteLength, pixels: 0 };
  return { size, copyFor: () => Promise.resolve(copy) };
}

export interface CanvasImageSources {
  /** What to draw for an image, or null for a placeholder. */
  resolve(src: string, image: CanvasImage): string | SvgImagePart | null;
  /** The size of an image's file, once it stands upright. */
  sizeOf(src: string): PixelSize | undefined;
  warnings: string[];
}

/** The images among some objects, by the file they show. */
function imagesBySource(objects: readonly CanvasObject[]): Map<string, CanvasImage[]> {
  const bySource = new Map<string, CanvasImage[]>();
  for (const obj of objects) {
    if (obj.type !== 'image') continue;
    const sharing = bySource.get(obj.src);
    if (sharing) sharing.push(obj);
    else bySource.set(obj.src, [obj]);
  }
  return bySource;
}

/** An image's file, and the places that show it. */
type SharedImage = [src: string, places: CanvasImage[]];

/** Resolves with what is wrong with an image, or null when it can be drawn. */
type PrepareImage = (image: SharedImage, maxBytes: number) => Promise<string | null>;

/**
 * Prepare images side by side, and then the ones whose file is so large that
 * only sharp can make a copy for the rasteriser.
 */
async function prepareAll(
  images: SharedImage[],
  prepare: PrepareImage
): Promise<(string | null)[]> {
  const problems = await mapWithConcurrency(images, READ_CONCURRENCY, (image) =>
    prepare(image, MAX_RENDER_IMAGE_BYTES)
  );
  if (!(await imageService.canResize())) return problems;

  // One after the other, as a server may have only 512 MB for everything
  return mapSequential(images, async (image, index) =>
    problems[index] === TOO_LARGE.problem ? prepare(image, MAX_COPIED_IMAGE_BYTES) : problems[index]
  );
}

/**
 * Load the images among the objects a render draws. A failure costs a
 * placeholder, not the render.
 */
export async function loadCanvasImages(
  objects: readonly CanvasObject[],
  media: CanvasMediaSource,
  view: RenderView
): Promise<CanvasImageSources> {
  const bySource = [...imagesBySource(objects)];
  const sizes = new Map<string, PixelSize>();
  const drawn = new Map<CanvasImage, string | SvgImagePart>();
  let totalBytes = 0;
  let totalPixels = 0;
  let decodedPixels = 0;
  let full = false;

  const mayDecode = (pixels: number): boolean => {
    decodedPixels += pixels;
    full ||= decodedPixels > MAX_RENDER_DECODED_PIXELS;
    return !full;
  };

  // Decided as each one arrives, so a canvas of large images only ever holds what
  // fits. Once one does not, the rest are not read, even any small enough to fit.
  const prepare: PrepareImage = async ([src, places], maxBytes) => {
    if (full) return PAST_THE_BUDGET;
    const file = await loadFile(src, media, maxBytes);
    if ('problem' in file) return file.problem;
    if (file.data.byteLength > (file.svg ? MAX_RENDER_IMAGE_BYTES : maxBytes)) {
      return TOO_LARGE.problem;
    }
    const image = file.svg ? readSvgImage(file.data) : await readRasterImage(file.data, mayDecode);
    if ('problem' in image) return image.problem;

    const made = await mapWithConcurrency(places, READ_CONCURRENCY, (place) =>
      image.copyFor(place, view)
    );
    const copies = made.filter((copy) => copy !== null);
    if (copies.length < places.length) return full ? PAST_THE_BUDGET : UNREADABLE;

    // Each place embeds and decodes a copy of its own, even of the same text.
    const bytes = copies.reduce((sum, copy) => sum + copy.bytes, totalBytes);
    const pixels = copies.reduce((sum, copy) => sum + copy.pixels, totalPixels);
    if (bytes > MAX_RENDER_TOTAL_IMAGE_BYTES || pixels > MAX_RENDER_TOTAL_IMAGE_PIXELS) {
      full = true;
      return PAST_THE_BUDGET;
    }
    totalBytes = bytes;
    totalPixels = pixels;
    sizes.set(src, image.size);
    copies.forEach(({ href, placed }, index) => {
      drawn.set(places[index], placed ? { href, ...placed } : href);
    });
    return null;
  };

  const problems = await prepareAll(bySource, prepare);
  const warnings = bySource.flatMap(([src], index) => {
    const problem = problems[index];
    if (!problem) return [];
    const label = src.startsWith('data:') ? 'An inline image' : `Image ${src}`;
    return [`${label} ${problem}, so it shows as a grey box.`];
  });

  return {
    resolve: (_src, image) => drawn.get(image) ?? null,
    sizeOf: (src) => sizes.get(src),
    warnings,
  };
}
