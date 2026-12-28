/** Markers of a JPEG: two bytes, of which the first is always 0xFF. */
const START_OF_IMAGE = 0xffd8;
const START_OF_PIXELS = 0xda;
const END_OF_IMAGE = 0xd9;
const COMMENT = 0xfe;

/** Of what applications add, the size of a pixel and the kind of colours. */
const NEEDED = [0xe0, 0xee];
const EXIF = 0xe1;
const COLOR_PROFILE = 0xe2;

/** `Exif` and `ICC_`, the first letters of a segment. */
const EXIF_LETTERS = 0x45786966;
const COLOR_PROFILE_LETTERS = 0x4943435f;

/** `Exif` and two zeros, which come before the camera's notes. */
const EXIF_HEADER_BYTES = 6;
const LITTLE_ENDIAN = 0x4949;
const ORIENTATION_TAG = 0x0112;
const ENTRY_BYTES = 12;

/**
 * Take out of a photo what its camera wrote beside the pixels: where it was
 * taken, when, and with what. Whoever gets a book or a shared project could
 * read it otherwise. The pixels stay as they are, byte for byte.
 *
 * Resolves with null for a photo that has to be drawn anew instead: one that
 * lies on its side, since only the notes say how to turn it, or one that isn't
 * whole. An image that isn't a JPEG comes back unchanged.
 */
export async function withoutPhotoNotes(image: Blob): Promise<Blob | null> {
  const start = new DataView(await image.slice(0, 2).arrayBuffer());
  if (start.byteLength < 2 || start.getUint16(0) !== START_OF_IMAGE) {
    return image;
  }
  try {
    return withoutNotes(new DataView(await image.arrayBuffer()), image.type);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function withoutNotes(jpeg: DataView<ArrayBuffer>, type: string): Blob | null {
  const kept: DataView<ArrayBuffer>[] = [];
  const keep = (from: number, to: number) =>
    kept.push(new DataView(jpeg.buffer, from, to - from));

  let at = 2;
  keep(0, at);
  while (jpeg.getUint8(at + 1) !== START_OF_PIXELS) {
    const end = segmentEnd(jpeg, at);
    if (isTurned(jpeg, at)) return null;
    if (!isNote(jpeg, at)) keep(at, end);
    at = end;
  }
  keep(at, endOfPicture(jpeg, at));
  return new Blob(kept, { type });
}

/** A segment is a marker, how long the rest of it is, and that rest. */
function segmentEnd(jpeg: DataView, at: number): number {
  if (jpeg.getUint8(at) !== 0xff || jpeg.getUint8(at + 1) === 0xff) {
    throw new RangeError('The JPEG has no segment here');
  }
  return at + 2 + jpeg.getUint16(at + 2);
}

/** Whether a viewer can show the picture just as well without this segment. */
function isNote(jpeg: DataView, at: number): boolean {
  const marker = jpeg.getUint8(at + 1);
  if (marker === COLOR_PROFILE) {
    // Phones also list here the pictures they append, such as a film
    return jpeg.getUint32(at + 4) !== COLOR_PROFILE_LETTERS;
  }
  const isFromApplication = marker >= 0xe0 && marker <= 0xef;
  return marker === COMMENT || (isFromApplication && !NEEDED.includes(marker));
}

/** Whether this segment tells a viewer to turn or mirror the picture. */
function isTurned(jpeg: DataView, at: number): boolean {
  if (
    jpeg.getUint8(at + 1) !== EXIF ||
    jpeg.getUint32(at + 4) !== EXIF_LETTERS
  ) {
    return false;
  }
  const notes = new DataView(jpeg.buffer, at + 4 + EXIF_HEADER_BYTES);
  const littleEndian = notes.getUint16(0) === LITTLE_ENDIAN;
  const directory = notes.getUint32(4, littleEndian);
  const count = notes.getUint16(directory, littleEndian);
  for (let i = 0; i < count; i++) {
    const entry = directory + 2 + i * ENTRY_BYTES;
    if (notes.getUint16(entry, littleEndian) === ORIENTATION_TAG) {
      const orientation = notes.getUint16(entry + 8, littleEndian);
      return orientation >= 2 && orientation <= 8;
    }
  }
  return false;
}

/**
 * Where the picture ends. A phone may append more, such as the short film of a
 * moving photo, which says as much as the notes do.
 */
function endOfPicture(jpeg: DataView<ArrayBuffer>, pixels: number): number {
  const bytes = new Uint8Array(jpeg.buffer);
  let at = pixels;
  while (at >= 0) {
    const marker = jpeg.getUint8(at + 1);
    if (marker === END_OF_IMAGE) return at + 2;
    // Pixels in several passes have segments between them
    const isPixels = marker === 0 || (marker >= 0xd0 && marker <= 0xd7);
    at = bytes.indexOf(0xff, isPixels ? at + 2 : segmentEnd(jpeg, at));
  }
  throw new RangeError('The JPEG has no end');
}
