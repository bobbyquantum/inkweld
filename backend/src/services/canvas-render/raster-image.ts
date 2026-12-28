/**
 * Makes what the rasteriser gets of an image that is made of pixels: upright,
 * and only the part and the pixels that a render shows. Also makes smaller
 * copies of whole images, for services that take no large ones.
 *
 * The rasteriser decodes every image in full before it draws, on the server's
 * only thread and into WebAssembly memory that never shrinks. Eight photos as a
 * phone takes them would keep everyone waiting for seconds, and the server half
 * a gigabyte larger until it restarts.
 */

import {
  type CanvasImage,
  canvasImageCrop,
  canvasImageRect,
  type CanvasRect,
  type CanvasRenderPlan,
} from '@inkweld/canvas';
import {
  imageService,
  type PixelSize,
  readImageSize,
  readJpegOrientation,
  sniffImageType,
} from '../image.service';
import { dataUri, ensureRasteriser, rasterise } from './rasterise';

/** What a render shows, and its pixels for each canvas unit. */
export type RenderView = Pick<CanvasRenderPlan, 'region' | 'scale'>;

/** Why an image is not drawn, in words that follow its name. */
export interface ImageProblem {
  problem: string;
}

/** An image as text, for an SVG to hold, and what that takes. */
export interface EmbeddedImage {
  href: string;
  bytes: number;
  pixels: number;
}

/** What goes into one place that shows an image. */
export interface ImageCopy extends EmbeddedImage {
  /** Where it goes, if it is a part, in the object's own coordinates. */
  placed?: CanvasRect;
}

/** An image that has been read and can be drawn. */
export interface ReadImage {
  /** Its size once it stands upright. */
  size: PixelSize;
  /** Make the copy for one place that shows it. Null when that fails. */
  copyFor(place: CanvasImage, view: RenderView): Promise<ImageCopy | null>;
}

/** A copy of an image, or of a part of it, as a file of its own. */
export interface ImageFileCopy {
  data: Uint8Array;
  contentType: string;
}

export const TOO_LARGE: ImageProblem = { problem: 'is too large to draw here' };

/** The largest file that the rasteriser gets as it is. It holds it three times. */
export const MAX_RENDER_IMAGE_BYTES = 16 * 1024 * 1024;

/**
 * The most pixels of one image that the rasteriser decodes. The size of a file
 * says little about them: a 1.5 MB PNG of one colour can hold 400 million.
 */
export const MAX_RENDER_IMAGE_PIXELS = 16 * 1024 * 1024;

/**
 * The formats it can decode, with the most pixels it may have to. Its GIF
 * decoder refuses a frame past 50 MB, and leaves a gap with no error.
 */
const DECODABLE = new Map([
  ['image/png', MAX_RENDER_IMAGE_PIXELS],
  ['image/jpeg', MAX_RENDER_IMAGE_PIXELS],
  ['image/gif', 12_500_000],
]);

/** With this share of its pixels left, a copy is not worth making. */
const NOT_WORTH_COPYING = 0.75;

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

interface RasterFile {
  data: Buffer;
  /** Its size once it stands upright. */
  size: PixelSize;
  /** How it is stored, or null when only sharp can decode it. */
  stored: { type: string; size: PixelSize; orientation: number } | null;
}

/** A part of a file, and with how many pixels it is wanted. */
interface Cut {
  part: CanvasRect;
  size: PixelSize;
}

/** The part of a file that a place shows, and where it goes. */
interface PlacedCut extends Cut {
  placed: CanvasRect;
}

/** For the empty strip beside an image that fits inside its box. */
const NOTHING: ImageCopy = {
  href: '',
  placed: { x: 0, y: 0, width: 0, height: 0 },
  bytes: 0,
  pixels: 0,
};

const pixelsIn = ({ width, height }: PixelSize): number => width * height;

async function readFile(data: Buffer): Promise<RasterFile | ImageProblem> {
  const type = sniffImageType(data);
  const limit = type === null ? undefined : DECODABLE.get(type);
  if (type !== null && limit !== undefined) {
    const size = readImageSize(data, type);
    if (!size) return { problem: 'is a damaged image file' };
    if (pixelsIn(size) <= limit) {
      const orientation = type === 'image/jpeg' ? readJpegOrientation(data) : 1;
      // From 5 on, an orientation turns an image onto its side.
      const upright = orientation < 5 ? size : { width: size.height, height: size.width };
      return { data, size: upright, stored: { type, size, orientation } };
    }
  }
  // WebP and AVIF, or too many pixels to decode here. Sharp can read them where
  // it runs, which is not Workers.
  const size = await imageService.readUprightSize(data);
  if (size) return { data, size, stored: null };
  return limit === undefined
    ? { problem: `is ${type ?? 'an unknown format'}, which cannot be drawn here` }
    : TOO_LARGE;
}

/** What a place shows of a file, or null when that is none of it. */
function cutFor(place: CanvasImage, file: PixelSize, view: RenderView): PlacedCut | null {
  const crop = canvasImageCrop(place, view.region, file);
  const part = crop?.source ?? { x: 0, y: 0, ...file };
  const placed = crop?.placed ?? canvasImageRect(place, file);
  // Asked like this, a size that is not a number counts as none.
  if (!(part.width > 0 && part.height > 0)) return null;

  const drawn =
    view.scale *
    Math.max(
      Math.abs(placed.width * place.scaleX) / part.width,
      Math.abs(placed.height * place.scaleY) / part.height
    );
  const scale = Math.min(1, drawn, Math.sqrt(MAX_RENDER_IMAGE_PIXELS / pixelsIn(part)));
  const scaled = (length: number) => Math.max(1, Math.round(length * scale));
  return { part, placed, size: { width: scaled(part.width), height: scaled(part.height) } };
}

/**
 * Cut a part out of a file with the rasteriser, for Workers, which have no
 * sharp. It decodes one image at a time, so each uses the memory of the last.
 */
async function cutWithRasteriser(
  { data, stored }: RasterFile,
  { part, size }: Cut
): Promise<ImageFileCopy | null> {
  if (!stored) return null;
  await ensureRasteriser();
  const { width, height } = stored.size;
  const [a, b, c, d] = TURNS[stored.orientation - 1];
  const x = (a < 0 ? width : 0) + (c < 0 ? height : 0);
  const y = (b < 0 ? width : 0) + (d < 0 ? height : 0);
  const turned = `<image transform="matrix(${a} ${b} ${c} ${d} ${x} ${y})" width="${width}" height="${height}" preserveAspectRatio="none" href="${dataUri(stored.type, data)}"/>`;
  const shown = `width="${part.width}" height="${part.height}" viewBox="${part.x} ${part.y} ${part.width} ${part.height}"`;
  // By its longer side, so that rounding never makes it longer than asked for.
  const png = rasterise(`<svg xmlns="http://www.w3.org/2000/svg" ${shown}>${turned}</svg>`, {
    fitTo:
      size.height > size.width
        ? { mode: 'height', value: size.height }
        : { mode: 'width', value: size.width },
  });
  return { data: png, contentType: 'image/png' };
}

async function cutOut(file: RasterFile, cut: Cut): Promise<ImageFileCopy | null> {
  const whole = pixelsIn(cut.part) === pixelsIn(file.size);
  const made = await imageService.cutOut(file.data, whole ? null : cut.part, cut.size);
  return made ?? cutWithRasteriser(file, cut);
}

async function embedCut(file: RasterFile, cut: Cut): Promise<EmbeddedImage | null> {
  const copy = await cutOut(file, cut);
  return (
    copy && {
      href: dataUri(copy.contentType, copy.data),
      bytes: copy.data.byteLength,
      pixels: pixelsIn(cut.size),
    }
  );
}

/** The size of an image once no side of it is longer than `maxEdge`. */
function within({ width, height }: PixelSize, maxEdge: number): PixelSize {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const scaled = (length: number) => Math.max(1, Math.round(length * scale));
  return { width: scaled(width), height: scaled(height) };
}

/**
 * The longest side of a copy that the rasteriser makes. It writes PNGs, which
 * are large for a photo, and a Worker has 128 MB for everything it does.
 */
const MAX_RASTERISED_EDGE = 1024;

/**
 * Make a copy of a whole image that stands upright, with no side longer than
 * `maxEdge`. Null when it cannot be read here.
 */
export async function uprightCopy(data: Buffer, maxEdge: number): Promise<ImageFileCopy | null> {
  const file = await readFile(data);
  if ('problem' in file) return null;
  const { size } = file;
  const made = await imageService.cutOut(data, null, within(size, maxEdge));
  return (
    made ??
    cutWithRasteriser(file, {
      part: { x: 0, y: 0, ...size },
      size: within(size, Math.min(maxEdge, MAX_RASTERISED_EDGE)),
    })
  );
}

/**
 * Read an image that is made of pixels, so that it can be drawn. Each copy that
 * is not the file itself takes decoding the file, which `mayDecode` can refuse.
 */
export async function readRasterImage(
  data: Buffer,
  mayDecode: (pixels: number) => boolean
): Promise<ReadImage | ImageProblem> {
  const file = await readFile(data);
  if ('problem' in file) return file;
  const { size, stored } = file;

  // Places that show the same share the text, so it is made and held once.
  const made = new Map<string, Promise<EmbeddedImage | null>>();
  const once = (key: string, make: () => Promise<EmbeddedImage | null>) => {
    const image = made.get(key) ?? make();
    made.set(key, image);
    return image;
  };
  const mayGoAsStored = stored?.orientation === 1 && data.byteLength <= MAX_RENDER_IMAGE_BYTES;
  const asStored = (type: string) =>
    Promise.resolve({
      href: dataUri(type, data),
      bytes: data.byteLength,
      pixels: pixelsIn(size),
    });

  return {
    size,
    async copyFor(place, view) {
      const cut = cutFor(place, size, view);
      if (!cut) return NOTHING;
      if (mayGoAsStored && pixelsIn(cut.size) > pixelsIn(size) * NOT_WORTH_COPYING) {
        return once('as stored', () => asStored(stored.type));
      }
      const copy = await once(JSON.stringify([cut.part, cut.size]), () =>
        mayDecode(pixelsIn(size)) ? embedCut(file, cut) : Promise.resolve(null)
      );
      return copy && { ...copy, placed: cut.placed };
    },
  };
}
