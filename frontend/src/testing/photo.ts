/** Letters, or numbers from 0 to 255. */
export type Bytes = string | readonly number[];

/** What a phone's photo is made of, in the order it is in the file. */
export interface PhotoParts {
  /** The orientation in the camera's notes: 1 is upright, 6 on its side. */
  orientation?: number;
  /** Whether the camera wrote its numbers with the smallest byte first. */
  littleEndian?: boolean;
  /** What comes before the pixels, between the notes and them. */
  segments?: readonly number[][];
  /** The pixels, or what stands in for them. */
  pixels?: readonly number[];
  /** What the phone appended to the picture. */
  after?: Bytes;
}

export const bytesOf = (content: Bytes): number[] =>
  typeof content === 'string'
    ? Array.from(content, letter => letter.codePointAt(0) ?? 0)
    : [...content];

/** A segment of a JPEG: a marker, its length and what is in it. */
export function jpegSegment(marker: number, ...content: Bytes[]): number[] {
  const bytes = content.flatMap(bytesOf);
  const length = bytes.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...bytes];
}

/** The notes of a camera, with its name and how the photo has to be turned. */
export function cameraNotes(orientation = 1, littleEndian = false): number[] {
  const number = (value: number, size: number): number[] => {
    const bytes = Array.from(
      { length: size },
      (_, i) => (value >> (8 * i)) & 0xff
    );
    return littleEndian ? bytes : bytes.reverse();
  };
  const entry = (tag: number, type: number, count: number, value: number[]) => [
    ...number(tag, 2),
    ...number(type, 2),
    ...number(count, 4),
    ...value,
  ];
  return [
    ...bytesOf(littleEndian ? 'II' : 'MM'),
    ...number(42, 2),
    ...number(8, 4),
    ...number(2, 2),
    ...entry(0x010f, 2, 4, bytesOf('ACME')),
    ...entry(0x0112, 3, 1, [...number(orientation, 2), 0, 0]),
    ...number(0, 4),
  ];
}

/** The same notes as they are in a JPEG. */
export const exifSegment = (
  orientation?: number,
  littleEndian?: boolean
): number[] =>
  jpegSegment(0xe1, 'Exif\0\0', cameraNotes(orientation, littleEndian));

/** Stands in for the pixels: a byte 0xFF in them is followed by a zero. */
const PIXELS = [1, 2, 0xff, 0, 3, 0xff, 0xd0, 4];

/** A JPEG file. It is put together from bytes, and shows nothing. */
export function photoBytes({
  orientation,
  littleEndian,
  segments = [],
  pixels = PIXELS,
  after = '',
}: PhotoParts = {}): number[] {
  return [
    0xff,
    0xd8,
    ...(orientation ? exifSegment(orientation, littleEndian) : []),
    ...segments.flat(),
    ...jpegSegment(0xda, [1, 1, 0, 0, 63, 0]),
    ...pixels,
    0xff,
    0xd9,
    ...bytesOf(after),
  ];
}

/** The same as a file that somebody picks. */
export function photoFile(name: string, parts?: PhotoParts): File {
  return new File([new Uint8Array(photoBytes(parts))], name, {
    type: 'image/jpeg',
  });
}

/** The same as text. */
export const photoDataUrl = (parts?: PhotoParts): string =>
  `data:image/jpeg;base64,${btoa(String.fromCodePoint(...photoBytes(parts)))}`;
