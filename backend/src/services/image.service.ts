// Lazy-loaded sharp - only works in Node/Bun, not in Workers.
// The load is cached as a promise, not a flag: callers that arrive while the
// import is still in flight wait for it instead of being told there is no
// sharp and skipping validation and processing.
let sharpLoad: Promise<typeof import('sharp').default | null> | null = null;

import { logger } from './logger.service';

function getSharp(): Promise<typeof import('sharp').default | null> {
  sharpLoad ??= loadSharp();
  return sharpLoad;
}

async function loadSharp(): Promise<typeof import('sharp').default | null> {
  // Check if we're in Workers runtime
  const isWorkers =
    typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';
  if (isWorkers) {
    return null;
  }

  try {
    const sharpModule = await import('sharp');
    return sharpModule.default;
  } catch {
    return null;
  }
}

/**
 * Maximum size of a background image upload, before processing. Generous
 * enough for a phone photo, small enough that a hostile admin session cannot
 * park hundreds of megabytes in storage.
 */
export const MAX_BACKGROUND_UPLOAD_BYTES = 12 * 1024 * 1024;

/**
 * Decoded-pixel ceiling for full-bleed uploads (backgrounds, banners). The byte
 * cap alone does not bound decode cost: a highly compressed image can be tiny on
 * the wire and enormous in memory. 40 megapixels is well above any real photo
 * (an 8K frame is 33 MP) and far below sharp's permissive default.
 */
export const MAX_BACKGROUND_INPUT_PIXELS = 40_000_000;

/**
 * Decoded-pixel ceiling for avatars and project covers. Their 10 MB byte cap
 * does not bound decode cost either, and both are scaled down to a few
 * megapixels at most, so the background ceiling is ample here too.
 */
export const MAX_IMAGE_INPUT_PIXELS = MAX_BACKGROUND_INPUT_PIXELS;

const MEGABYTE = 1024 * 1024;

/** Size of an avatar or a project cover that is uploaded, before processing. */
const MAX_IMAGE_BYTES = 10 * MEGABYTE;

function tooLarge(maxBytes: number): { valid: false; error: string } {
  return { valid: false, error: `Image too large (max ${Math.floor(maxBytes / MEGABYTE)}MB)` };
}

/**
 * Identify an image from its magic bytes.
 *
 * Used instead of trusting the multipart content type, and it is the only
 * check available on Workers where sharp cannot decode the file. Returns null
 * for anything that is not a raster image we are willing to serve — notably
 * SVG, which is a markup format and stays out of the background pipeline.
 */
export function sniffImageType(buffer: Buffer): string | null {
  if (buffer.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }

  // GIF: "GIF87a" / "GIF89a"
  if (
    buffer
      .subarray(0, 6)
      .toString('latin1')
      .match(/^GIF8[79]a$/)
  ) {
    return 'image/gif';
  }

  // RIFF container: "RIFF" .... "WEBP"
  if (
    buffer.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buffer.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }

  // ISO-BMFF container: "....ftypavif" / "....ftypavis"
  if (buffer.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('latin1');
    if (brand === 'avif' || brand === 'avis') {
      return 'image/avif';
    }
  }

  return null;
}

/**
 * Whether a file of the type {@link sniffImageType} found is there to its end.
 * Only a PNG, a JPEG and a WebP say where that is; the others count as whole.
 */
export function isWholeImage(buffer: Buffer, type: string): boolean {
  switch (type) {
    case 'image/png':
      return buffer.lastIndexOf('IEND') > 0;
    case 'image/jpeg':
      return buffer.lastIndexOf(Buffer.from([0xff, 0xd9])) > 0;
    case 'image/webp':
      return buffer.length >= buffer.readUInt32LE(4) + 8;
    default:
      return true;
  }
}

/** The size of an image, in pixels. */
export interface PixelSize {
  width: number;
  height: number;
}

/** A part of an image, in its own pixels. */
export interface PixelRect extends PixelSize {
  x: number;
  y: number;
}

/** The segments of a JPEG that come before its pixels. */
function* jpegSegments(buffer: Buffer): Generator<{ marker: number; content: Buffer }> {
  let offset = 2;
  while (offset + 4 <= buffer.length && buffer[offset] === 0xff) {
    const marker = buffer[offset + 1];
    if (marker === 0xff) {
      // Padding before a marker.
      offset++;
      continue;
    }
    // The pixels start here, and have no segments.
    if (marker === 0xda) return;
    const next = offset + 2 + buffer.readUInt16BE(offset + 2);
    yield { marker, content: buffer.subarray(offset + 4, next) };
    offset = next;
  }
}

/** A JPEG's size is in its frame header, after any number of other segments. */
function readJpegSize(buffer: Buffer): PixelSize | null {
  for (const { marker, content } of jpegSegments(buffer)) {
    // Frame headers are C0 to CF, apart from three other segments in that range.
    const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame && content.length >= 5) {
      return { height: content.readUInt16BE(1), width: content.readUInt16BE(3) };
    }
  }
  return null;
}

const EXIF_HEADER = 'Exif\0\0';
const EXIF_ORIENTATION_TAG = 0x0112;

/** Look for the orientation in the first directory of EXIF data. */
function readExifOrientation(exif: Buffer): number {
  const view = new DataView(exif.buffer, exif.byteOffset, exif.byteLength);
  try {
    const littleEndian = view.getUint16(0) === 0x4949;
    const directory = view.getUint32(4, littleEndian);
    const entries = view.getUint16(directory, littleEndian);
    for (let i = 0; i < entries; i++) {
      const entry = directory + 2 + i * 12;
      if (view.getUint16(entry, littleEndian) !== EXIF_ORIENTATION_TAG) continue;
      const orientation = view.getUint16(entry + 8, littleEndian);
      return orientation >= 1 && orientation <= 8 ? orientation : 1;
    }
  } catch {
    // The data ends too early, which says as much as no data.
  }
  return 1;
}

/**
 * How a JPEG has to be turned to stand upright, as an EXIF orientation: from 1,
 * which is as it is, to 8. A phone stores a photo as its sensor saw it, with
 * this note beside it, and browsers go by the note. Reads the bytes itself
 * because Workers have no sharp to ask.
 */
export function readJpegOrientation(buffer: Buffer): number {
  for (const { marker, content } of jpegSegments(buffer)) {
    const isExif =
      marker === 0xe1 && content.toString('latin1', 0, EXIF_HEADER.length) === EXIF_HEADER;
    if (isExif) return readExifOrientation(content.subarray(EXIF_HEADER.length));
  }
  return 1;
}

/** A WebP has one of three headers, each with the size at another place. */
function readWebpSize(buffer: Buffer): PixelSize | null {
  if (buffer.length < 30) return null;
  switch (buffer.toString('latin1', 12, 16)) {
    case 'VP8X':
      return { width: buffer.readUIntLE(24, 3) + 1, height: buffer.readUIntLE(27, 3) + 1 };
    case 'VP8L': {
      const bits = buffer.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    case 'VP8 ':
      return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
    default:
      return null;
  }
}

/**
 * The pixel size in the header of a PNG, JPEG, GIF or WebP, of the type
 * {@link sniffImageType} found. Null when it has none to read, or no pixels.
 * Reads the bytes itself because Workers have no sharp to ask.
 */
export function readImageSize(buffer: Buffer, type: string): PixelSize | null {
  let size: PixelSize | null = null;
  if (type === 'image/png' && buffer.length >= 24) {
    // The header chunk always comes first.
    size = { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  } else if (type === 'image/gif' && buffer.length >= 10) {
    size = { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
  } else if (type === 'image/jpeg') {
    size = readJpegSize(buffer);
  } else if (type === 'image/webp') {
    size = readWebpSize(buffer);
  }
  return size && size.width > 0 && size.height > 0 ? size : null;
}

export class ImageService {
  /**
   * Process and resize an uploaded image
   */
  async processImage(
    buffer: Buffer,
    options: {
      width?: number;
      height?: number;
      fit?: 'cover' | 'contain' | 'fill' | 'inside' | 'outside';
      format?: 'jpeg' | 'png' | 'webp';
      quality?: number;
      /** Never scale an image up to reach the target box. */
      withoutEnlargement?: boolean;
      /** Refuse to decode images with more pixels than this. */
      limitInputPixels?: number;
    } = {}
  ): Promise<Buffer> {
    const sharp = await getSharp();

    // In Workers, skip processing and return original buffer
    if (!sharp) {
      logger.warn('ImageService', 'Running in Workers mode - image processing disabled');
      return buffer;
    }

    const {
      width = 800,
      height,
      fit = 'inside',
      format = 'jpeg',
      quality = 80,
      withoutEnlargement = false,
      limitInputPixels,
    } = options;

    // A phone stores a photo as its sensor saw it, with a note on how to turn it.
    // What is written here has no such note, so the photo itself is turned.
    let image = (
      limitInputPixels ? sharp(buffer, { limitInputPixels }) : sharp(buffer)
    ).autoOrient();

    // Resize
    if (width || height) {
      image = image.resize(width, height, { fit, withoutEnlargement });
    }

    // Convert format
    switch (format) {
      case 'jpeg':
        // A JPEG has no transparency: what was empty would come out black.
        image = image.flatten({ background: '#ffffff' }).jpeg({ quality });
        break;
      case 'png':
        image = image.png({ quality });
        break;
      case 'webp':
        image = image.webp({ quality });
        break;
    }

    return await image.toBuffer();
  }

  /** Whether images can be resized here, which takes sharp. Workers has none. */
  async canResize(): Promise<boolean> {
    return (await getSharp()) !== null;
  }

  /**
   * The size of an image of any kind once it stands upright. Null where sharp is
   * not available (Workers) or cannot read it.
   */
  async readUprightSize(buffer: Buffer): Promise<PixelSize | null> {
    const sharp = await getSharp();
    if (!sharp) return null;
    try {
      const { autoOrient } = await sharp(buffer, {
        limitInputPixels: MAX_IMAGE_INPUT_PIXELS,
      }).metadata();
      return { width: autoOrient.width, height: autoOrient.height };
    } catch {
      return null;
    }
  }

  /**
   * Turn an image upright, cut a part out of it (null for all of it) and scale
   * that to a size. A photo stays a JPEG; the rest become PNGs, which lose
   * nothing. Null where sharp is not available (Workers) or cannot read it.
   */
  async cutOut(
    buffer: Buffer,
    part: PixelRect | null,
    size: PixelSize
  ): Promise<{ data: Buffer; contentType: string } | null> {
    const sharp = await getSharp();
    if (!sharp) return null;
    try {
      // A browser shows what it can of a damaged file, so this does too.
      let image = sharp(buffer, {
        limitInputPixels: MAX_IMAGE_INPUT_PIXELS,
        failOn: 'none',
      }).autoOrient();
      if (part) {
        const { x: left, y: top, width, height } = part;
        image = image.extract({ left, top, width, height });
      }
      image = image.resize({ ...size, fit: 'fill' });
      return sniffImageType(buffer) === 'image/jpeg'
        ? {
            data: await image.jpeg({ quality: 90, chromaSubsampling: '4:4:4' }).toBuffer(),
            contentType: 'image/jpeg',
          }
        : { data: await image.png().toBuffer(), contentType: 'image/png' };
    } catch {
      return null;
    }
  }

  /**
   * Process avatar image
   */
  async processAvatar(buffer: Buffer): Promise<Buffer> {
    return await this.processImage(buffer, {
      width: 200,
      height: 200,
      fit: 'cover',
      format: 'png',
      quality: 90,
      limitInputPixels: MAX_IMAGE_INPUT_PIXELS,
    });
  }

  /**
   * Process project cover image
   * Uses 1:1.6 portrait aspect ratio (1600x2560 at 300 DPI) to match frontend cropper
   */
  async processCoverImage(buffer: Buffer): Promise<Buffer> {
    return await this.processImage(buffer, {
      width: 1600,
      height: 2560,
      fit: 'inside', // Don't crop - image is already cropped by frontend
      format: 'jpeg',
      quality: 90,
      limitInputPixels: MAX_IMAGE_INPUT_PIXELS,
    });
  }

  /**
   * Process a background image for the login/home surfaces.
   *
   * Backgrounds are full-bleed, so they are capped at 2560x1440 (enough for a
   * 2x 1280-wide viewport) and re-encoded to webp, which typically turns a
   * multi-megabyte PNG into a few hundred kilobytes. Every visitor of the
   * login page downloads this file, so the size matters more than usual.
   *
   * When sharp is unavailable (Workers, or a failed native build) the original
   * bytes are stored as-is; the returned content type reflects what was
   * actually produced so callers never mislabel the response.
   */
  async processBackground(buffer: Buffer): Promise<{ data: Buffer; contentType: string }> {
    const sharp = await getSharp();

    if (!sharp) {
      // No transcoding available — keep the upload, but label it honestly.
      return {
        data: buffer,
        contentType: sniffImageType(buffer) ?? 'application/octet-stream',
      };
    }

    const data = await this.processImage(buffer, {
      width: 2560,
      height: 1440,
      fit: 'inside',
      format: 'webp',
      quality: 80,
      // A cap, not a target: upscaling a small source would cost bytes and
      // add nothing but blur.
      withoutEnlargement: true,
      limitInputPixels: MAX_BACKGROUND_INPUT_PIXELS,
    });

    return { data, contentType: 'image/webp' };
  }

  /**
   * Process a profile banner.
   *
   * Banners are wide strips across the top of the profile card, cropped to
   * 3:1 by the client. Capped at 1800x600 (a 2x 900px-wide card) and encoded
   * as webp for the same reasons as {@link processBackground}: anyone who can
   * see the profile downloads it.
   */
  async processBanner(buffer: Buffer): Promise<{ data: Buffer; contentType: string }> {
    const sharp = await getSharp();

    if (!sharp) {
      return {
        data: buffer,
        contentType: sniffImageType(buffer) ?? 'application/octet-stream',
      };
    }

    const data = await this.processImage(buffer, {
      width: 1800,
      height: 600,
      fit: 'inside',
      format: 'webp',
      quality: 82,
      withoutEnlargement: true,
      limitInputPixels: MAX_BACKGROUND_INPUT_PIXELS,
    });

    return { data, contentType: 'image/webp' };
  }

  /**
   * Validate an uploaded background image.
   *
   * Stricter than {@link validateImage}: SVG is rejected outright (it can
   * reference external resources and is served from an origin that hosts the
   * app), and the size cap applies even in Workers where we cannot inspect
   * the decoded dimensions.
   */
  async validateBackground(buffer: Buffer): Promise<{ valid: boolean; error?: string }> {
    if (buffer.length > MAX_BACKGROUND_UPLOAD_BYTES) return tooLarge(MAX_BACKGROUND_UPLOAD_BYTES);

    const sniffed = sniffImageType(buffer);
    if (!sniffed) {
      return {
        valid: false,
        error: 'Unsupported image format (use JPEG, PNG, WebP, GIF or AVIF)',
      };
    }

    const sharp = await getSharp();
    if (!sharp) {
      // Magic-byte sniffing is all we have in Workers; it already rules out
      // SVG and non-image payloads.
      return { valid: true };
    }

    try {
      const metadata = await sharp(buffer).metadata();
      if (!['jpeg', 'jpg', 'png', 'gif', 'webp', 'avif'].includes(metadata.format || '')) {
        return { valid: false, error: 'Unsupported image format' };
      }
      return { valid: true };
    } catch {
      return { valid: false, error: 'Invalid image file' };
    }
  }

  /**
   * Validate image file. A caller that has it in memory anyway can allow more
   * bytes than an upload has, except in Workers, where nothing scales it down.
   */
  async validateImage(
    buffer: Buffer,
    maxBytes = MAX_IMAGE_BYTES
  ): Promise<{ valid: boolean; error?: string }> {
    const sharp = await getSharp();

    // In Workers, do basic validation only
    if (!sharp) {
      return buffer.length > MAX_IMAGE_BYTES ? tooLarge(MAX_IMAGE_BYTES) : { valid: true };
    }

    try {
      const metadata = await sharp(buffer).metadata();

      // Check if format is supported
      if (!['jpeg', 'jpg', 'png', 'gif', 'webp'].includes(metadata.format || '')) {
        return { valid: false, error: 'Unsupported image format' };
      }

      if (buffer.length > maxBytes) return tooLarge(maxBytes);

      // Decoding is what costs memory, and a tiny file can hold a huge image.
      // Answer here with a 400 rather than let processing throw later.
      const { width = 0, height = 0 } = metadata;
      if (width * height > MAX_IMAGE_INPUT_PIXELS) {
        return {
          valid: false,
          error: `Image too large (max ${MAX_IMAGE_INPUT_PIXELS / 1_000_000} megapixels)`,
        };
      }

      return { valid: true };
    } catch {
      return { valid: false, error: 'Invalid image file' };
    }
  }
}

// Create singleton instance
export const imageService = new ImageService();
