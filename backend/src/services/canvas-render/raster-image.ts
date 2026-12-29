/**
 * Makes smaller copies of images, for services that take no large ones.
 *
 * Sharp does it where it runs. Workers have none, so there the rasteriser that
 * draws canvases for assistants does it.
 */

import {
  imageService,
  type PixelSize,
  readImageSize,
  readJpegOrientation,
  sniffImageType,
} from '../image.service';
import { MAX_RENDER_GIF_PIXELS, MAX_RENDER_IMAGE_PIXELS } from './images';
import { dataUri, ensureRasteriser, rasterise } from './rasterise';

/** A copy of an image as a file of its own. */
export interface ImageFileCopy {
  data: Uint8Array;
  contentType: string;
}

/** The formats that the rasteriser decodes, with the most pixels it may have to. */
const DECODABLE = new Map([
  ['image/png', MAX_RENDER_IMAGE_PIXELS],
  ['image/jpeg', MAX_RENDER_IMAGE_PIXELS],
  ['image/gif', MAX_RENDER_GIF_PIXELS],
]);

/**
 * The longest side of a copy that the rasteriser makes. It writes PNGs, which
 * are large for a photo, and a Worker has 128 MB for everything it does.
 */
const MAX_RASTERISED_EDGE = 1024;

/**
 * How each EXIF orientation turns an image: the first four numbers of an SVG
 * matrix. The last two move it back to where it started.
 */
const TURNS = [
  [1, 0, 0, 1],
  [-1, 0, 0, 1],
  [-1, 0, 0, -1],
  [1, 0, 0, -1],
  [0, 1, 1, 0],
  [0, 1, -1, 0],
  [0, -1, -1, 0],
  [0, -1, 1, 0],
] as const;

/** Make the copy with the rasteriser. Null for what it can't decode, or shouldn't. */
async function rasterisedCopy(data: Buffer, maxEdge: number): Promise<ImageFileCopy | null> {
  const type = sniffImageType(data);
  const stored = type && readImageSize(data, type);
  if (!stored || stored.width * stored.height > (DECODABLE.get(type) ?? 0)) return null;
  await ensureRasteriser();

  const { width, height } = stored;
  const orientation = type === 'image/jpeg' ? readJpegOrientation(data) : 1;
  const [a, b, c, d] = TURNS[orientation - 1];
  const x = (a < 0 ? width : 0) + (c < 0 ? height : 0);
  const y = (b < 0 ? width : 0) + (d < 0 ? height : 0);
  const image = `<image transform="matrix(${a} ${b} ${c} ${d} ${x} ${y})" width="${width}" height="${height}" preserveAspectRatio="none" href="${dataUri(type, data)}"/>`;

  // From 5 on, an orientation turns an image onto its side.
  const upright: PixelSize = orientation < 5 ? stored : { width: height, height: width };
  const size = `width="${upright.width}" height="${upright.height}"`;
  const isTall = upright.height > upright.width;
  const edge = isTall ? upright.height : upright.width;
  const png = rasterise(`<svg xmlns="http://www.w3.org/2000/svg" ${size}>${image}</svg>`, {
    fitTo: { mode: isTall ? 'height' : 'width', value: Math.min(edge, maxEdge) },
  });
  return { data: png, contentType: 'image/png' };
}

/**
 * Make a copy of an image that stands upright, with no side longer than
 * `maxEdge`. Null when it cannot be read here.
 */
export async function uprightCopy(data: Buffer, maxEdge: number): Promise<ImageFileCopy | null> {
  const made = await imageService.uprightCopy(data, maxEdge);
  return made ?? rasterisedCopy(data, Math.min(maxEdge, MAX_RASTERISED_EDGE));
}
