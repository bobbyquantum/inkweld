/** An image that says nothing but what it shows. */
export interface PlainImage {
  image: Blob;
  /** Whether it lies on its side. The file still says how to turn it. */
  isTurned: boolean;
}

/** A piece of an image file. */
interface FilePart {
  from: number;
  to: number;
  /**
   * A viewer needs the picture and nothing else. Notes come from a camera or a
   * photo program, texts from any other program. A signature says who or what
   * made the file, and only fits one that wasn't changed.
   */
  kind: 'picture' | 'note' | 'text' | 'signature';
  /** Where the camera's notes start, for a part that holds them. */
  exif?: number;
}

type ImageFile = DataView<ArrayBuffer>;
type Bytes = Uint8Array<ArrayBuffer>;
type PartKind = Pick<FilePart, 'kind' | 'exif'>;

interface ImageFormat {
  /** How a file of this format starts, in its first {@link START_BYTES}. */
  start: RegExp;
  partsOf(file: ImageFile): Generator<FilePart>;
  /** Make a file of what is left, which says how to turn it if it has to be. */
  join(kept: Bytes[], orientation: number): Bytes[];
}

/** Enough of a file to tell its format. */
const START_BYTES = 12;

/** The second byte of a JPEG's markers. The first one is always 0xFF. */
const START_OF_PIXELS = 0xda;
const END_OF_IMAGE = 0xd9;
const COMMENT = 0xfe;
const EXIF = 0xe1;
const COLOR_PROFILE = 0xe2;
const CREDENTIALS = 0xeb;
/** Of what applications add: the density, and how the colours are stored. */
const NEEDED_TO_SHOW = new Set([0xe0, 0xee]);

/** Letters at the start of a camera's notes, about how numbers are written. */
const LITTLE_ENDIAN = 0x4949;
const ORIENTATION_TAG = 0x0112;
const EXIF_ENTRY_BYTES = 12;

const PNG_START_BYTES = 8;
const PNG_TEXTS = new Set(['tEXt', 'zTXt', 'iTXt', 'tIME']);
/** Titles under which photo programs store their notes as a text. */
const PHOTO_TEXTS = ['XML:com.adobe.xmp', 'Raw profile type '];

/** Bits that say whether a WebP has notes of a camera and of a program. */
const WEBP_NOTE_FLAGS = 0b1100;
const WEBP_EXIF_FLAG = 0b1000;

const FORMATS: readonly ImageFormat[] = [
  { start: /^\xff\xd8/, partsOf: jpegParts, join: joinJpeg },
  { start: /^\x89PNG/, partsOf: pngParts, join: joinPng },
  { start: /^RIFF.{4}WEBP/s, partsOf: webpParts, join: joinWebp },
];

/**
 * Take out of an image what a camera or a program wrote beside the picture:
 * where and when it was taken, with what and by whom. Whoever gets a book or a
 * shared project could read it otherwise. The picture stays as it is, byte for
 * byte. An image without such notes comes back itself, and so does one that is
 * no JPEG, PNG or WebP.
 *
 * With `keepTexts`, texts of other programs stay in a PNG, such as the prompt
 * in an AI image.
 *
 * Resolves with null for an image that can't be read, and could only be drawn
 * anew.
 */
export async function withoutMetadata(
  image: Blob,
  { keepTexts = false } = {}
): Promise<PlainImage | null> {
  const start = await image.slice(0, START_BYTES).arrayBuffer();
  const letters = lettersAt(new DataView(start), 0, START_BYTES);
  const format = FORMATS.find(known => known.start.test(letters));
  if (!format) return { image, isTurned: false };

  const file = new DataView(await image.arrayBuffer());
  const isUnwanted = ({ kind }: FilePart) =>
    kind === 'note' || (kind === 'text' && !keepTexts);
  try {
    const parts = [...format.partsOf(file)];
    const orientation = orientationOf(file, parts);
    const isTurned = orientation > 1;
    if (!parts.some(isUnwanted)) return { image, isTurned };

    const kept = parts
      .filter(part => !isUnwanted(part) && part.kind !== 'signature')
      .map(({ from, to }) => new Uint8Array(file.buffer, from, to - from));
    const joined = format.join(kept, orientation);
    return { image: new Blob(joined, { type: image.type }), isTurned };
  } catch (error) {
    // It says that something is where the file has already ended
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/**
 * An image as a project stores it. A prompt stays in it, since the writer may
 * need it again, and an image that can't be read stays as it is.
 */
export async function imageToStore(image: Blob): Promise<Blob> {
  const plain = await withoutMetadata(image, { keepTexts: true });
  return plain?.image ?? image;
}

/** Bytes as letters, as far as the file goes. */
function lettersAt(file: ImageFile, at: number, length: number): string {
  const bytes = new Uint8Array(file.buffer.slice(at, at + length));
  return String.fromCodePoint(...bytes);
}

/** How a camera says the photo has to be turned, from 1 (not at all) to 8. */
function orientationOf(file: ImageFile, parts: readonly FilePart[]): number {
  const camera = parts.find(part => part.exif !== undefined);
  if (camera?.exif === undefined) return 1;
  try {
    const length = camera.to - camera.exif;
    return readOrientation(new DataView(file.buffer, camera.exif, length));
  } catch {
    // Nobody else can read these notes either
    return 1;
  }
}

function readOrientation(notes: DataView): number {
  const littleEndian = notes.getUint16(0) === LITTLE_ENDIAN;
  const directory = notes.getUint32(4, littleEndian);
  const count = notes.getUint16(directory, littleEndian);
  for (let i = 0; i < count; i++) {
    const entry = directory + 2 + i * EXIF_ENTRY_BYTES;
    if (notes.getUint16(entry, littleEndian) === ORIENTATION_TAG) {
      const orientation = notes.getUint16(entry + 8, littleEndian);
      return orientation <= 8 ? orientation : 1;
    }
  }
  return 1;
}

/** A segment is a marker, how long the rest of it is, and that rest. */
function* jpegParts(file: ImageFile): Generator<FilePart> {
  yield { from: 0, to: 2, kind: 'picture' };
  let from = markerFrom(file, 2);
  while (file.getUint8(from + 1) !== START_OF_PIXELS) {
    const to = segmentEnd(file, from);
    yield { from, to, ...jpegKind(file, from) };
    from = markerFrom(file, to);
  }
  const end = yield* passParts(file, from);
  // A phone may append more, such as the short film of a moving photo
  if (end < file.byteLength) {
    yield { from: end, to: file.byteLength, kind: 'note' };
  }
}

/**
 * The pixels, which can come in passes with segments between, and notes may be
 * among these too. Returns where they end, perhaps with the file: the rest of
 * a picture can be missing.
 */
function* passParts(
  file: ImageFile,
  start: number
): Generator<FilePart, number> {
  let from = start;
  while (from < file.byteLength) {
    const marker = nextMarker(file, from);
    if (marker > from) yield { from, to: marker, kind: 'picture' };
    if (marker === file.byteLength) return marker;
    if (file.getUint8(marker + 1) === END_OF_IMAGE) {
      yield { from: marker, to: marker + 2, kind: 'picture' };
      return marker + 2;
    }
    from =
      marker + 4 > file.byteLength
        ? file.byteLength
        : Math.min(file.byteLength, segmentEnd(file, marker));
    yield { from: marker, to: from, ...jpegKind(file, marker) };
  }
  return from;
}

const segmentEnd = (file: ImageFile, marker: number): number =>
  marker + 2 + file.getUint16(marker + 2);

/** The marker at a place, which may be filled up with bytes 0xFF. */
function markerFrom(file: ImageFile, at: number): number {
  if (file.getUint8(at) !== 0xff) {
    throw new RangeError('The JPEG has no segment here');
  }
  let marker = at;
  while (file.getUint8(marker + 1) === 0xff) marker++;
  return marker;
}

/** The first marker that ends the pixels from a place on, or the file's end. */
function nextMarker(file: ImageFile, start: number): number {
  const bytes = new Uint8Array(file.buffer);
  let at = bytes.indexOf(0xff, start);
  while (at >= 0 && at + 1 < bytes.length) {
    const next = bytes[at + 1];
    // The byte 0xFF itself is followed by a zero. Some marks stand alone.
    const isPixels = next === 0 || (next >= 0xd0 && next <= 0xd7);
    if (!isPixels && next !== 0xff) return at;
    at = bytes.indexOf(0xff, at + (isPixels ? 2 : 1));
  }
  return bytes.length;
}

function jpegKind(file: ImageFile, at: number): PartKind {
  const marker = file.getUint8(at + 1);
  const title = lettersAt(file, at + 4, 4);
  if (marker === EXIF && title === 'Exif') {
    return { kind: 'note', exif: at + 10 };
  }
  // Phones also list here the pictures they append
  if (marker === COLOR_PROFILE && title === 'ICC_') return { kind: 'picture' };
  if (marker === CREDENTIALS) return { kind: 'signature' };
  const isFromApplication = marker >= 0xe0 && marker <= 0xef;
  const isNote = isFromApplication && !NEEDED_TO_SHOW.has(marker);
  return { kind: isNote || marker === COMMENT ? 'note' : 'picture' };
}

function joinJpeg([start, ...rest]: Bytes[], orientation: number): Bytes[] {
  if (orientation <= 1) return [start, ...rest];
  const title = [...new TextEncoder().encode('Exif\0\0')];
  const notes = [...title, ...orientationNotes(orientation)];
  const segment = [0xff, EXIF, 0, notes.length + 2, ...notes];
  return [start, Uint8Array.from(segment), ...rest];
}

/** The shortest notes of a camera there can be: only how to turn the photo. */
function orientationNotes(orientation: number): number[] {
  return [
    [...new TextEncoder().encode('MM\0*\0\0\0\b')],
    // A list of one: the tag, a number of two bytes, once, and the number
    [0, 1],
    [ORIENTATION_TAG >> 8, ORIENTATION_TAG & 0xff, 0, 3, 0, 0, 0, 1],
    [0, orientation, 0, 0],
    [0, 0, 0, 0],
  ].flat();
}

/** A chunk is how long it is, its name, the content, and a checksum. */
function* pngParts(file: ImageFile): Generator<FilePart> {
  yield { from: 0, to: PNG_START_BYTES, kind: 'picture' };
  let from = PNG_START_BYTES;
  let name = '';
  while (from < file.byteLength && name !== 'IEND') {
    name = lettersAt(file, from + 4, 4);
    const to = Math.min(file.byteLength, from + 12 + file.getUint32(from));
    yield { from, to, ...pngKind(file, name, from + 8) };
    from = to;
  }
  // Some programs leave the end of a larger picture behind a cropped one
  if (from < file.byteLength) {
    yield { from, to: file.byteLength, kind: 'note' };
  }
}

function pngKind(file: ImageFile, name: string, content: number): PartKind {
  if (name === 'eXIf') return { kind: 'note', exif: content };
  if (name === 'caBX') return { kind: 'signature' };
  if (!PNG_TEXTS.has(name)) return { kind: 'picture' };
  const isFromPhoto = PHOTO_TEXTS.some(
    title => lettersAt(file, content, title.length) === title
  );
  return { kind: isFromPhoto ? 'note' : 'text' };
}

/** How to turn it stands behind the header, which is always the first chunk. */
function joinPng(kept: Bytes[], orientation: number): Bytes[] {
  if (orientation <= 1) return kept;
  const notes = orientationNotes(orientation);
  const content = [...new TextEncoder().encode('eXIf'), ...notes];
  const chunk = new Uint8Array(content.length + 8);
  const numbers = new DataView(chunk.buffer);
  numbers.setUint32(0, notes.length);
  chunk.set(content, 4);
  numbers.setUint32(content.length + 4, checksum(content));
  return [...kept.slice(0, 2), chunk, ...kept.slice(2)];
}

/** The checksum of a PNG's chunk (CRC-32). A viewer skips one that is wrong. */
function checksum(bytes: readonly number[]): number {
  let sum = 0xffffffff;
  for (const byte of bytes) {
    sum ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      sum = sum & 1 ? (sum >>> 1) ^ 0xedb88320 : sum >>> 1;
    }
  }
  return ~sum >>> 0;
}

/** A chunk is its name, how long it is, and the content. */
function* webpParts(file: ImageFile): Generator<FilePart> {
  yield { from: 0, to: START_BYTES, kind: 'picture' };
  const end = Math.min(file.byteLength, 8 + file.getUint32(4, true));
  let from = START_BYTES;
  while (from < end) {
    const length = file.getUint32(from + 4, true);
    const to = Math.min(file.byteLength, from + 8 + length + (length % 2));
    yield { from, to, ...webpKind(lettersAt(file, from, 4), from + 8) };
    from = to;
  }
  if (from < file.byteLength) {
    yield { from, to: file.byteLength, kind: 'note' };
  }
}

function webpKind(name: string, content: number): PartKind {
  if (name === 'EXIF') return { kind: 'note', exif: content };
  if (name === 'C2PA') return { kind: 'signature' };
  return { kind: name === 'XMP ' ? 'note' : 'picture' };
}

/** What a WebP says about itself at its start has to fit what is left. */
function joinWebp(kept: Bytes[], orientation: number): Bytes[] {
  const isTurned = orientation > 1;
  const file = new DataView(kept[0].buffer);
  const notes = orientationNotes(orientation);
  const chunk = [
    [...new TextEncoder().encode('EXIF')],
    [notes.length, 0, 0, 0],
    notes,
  ].flat();
  const parts = isTurned ? [...kept, Uint8Array.from(chunk)] : kept;
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  file.setUint32(4, size - 8, true);
  if (lettersAt(file, START_BYTES, 4) === 'VP8X') {
    const flags = START_BYTES + 8;
    const others = file.getUint8(flags) & ~WEBP_NOTE_FLAGS;
    file.setUint8(flags, isTurned ? others | WEBP_EXIF_FLAG : others);
  }
  return parts;
}
