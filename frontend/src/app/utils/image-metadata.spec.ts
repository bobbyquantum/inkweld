import { describe, expect, it } from 'vitest';

import {
  type Bytes,
  bytesOf,
  cameraNotes,
  exifSegment,
  jpegSegment,
  photoBytes,
  type PhotoParts,
} from '../../testing/photo';
import { imageToStore, withoutMetadata } from './image-metadata';

const JFIF = jpegSegment(0xe0, 'JFIF\0', [1, 1, 0, 0, 1, 0, 1, 0, 0]);
const COLORS = jpegSegment(0xe2, 'ICC_PROFILE\0', [1, 1], 'Display P3');
const ADOBE = jpegSegment(0xee, 'Adobe', [0, 100, 0, 0, 0, 0, 2]);
const TABLE = jpegSegment(0xdb, [0, 16, 11, 10]);
const CREDENTIALS = jpegSegment(0xeb, 'JP', [0, 1], 'jumb c2pa');

const blobOf = (bytes: readonly number[], type = 'image/jpeg') =>
  new Blob([new Uint8Array(bytes)], { type });

const read = async (
  bytes: readonly number[],
  options?: { keepTexts: boolean }
) => {
  const result = await withoutMetadata(blobOf(bytes), options);
  return (
    result && {
      bytes: [...new Uint8Array(await result.image.arrayBuffer())],
      isTurned: result.isTurned,
    }
  );
};

const plain = async (
  bytes: readonly number[],
  options?: { keepTexts: boolean }
) => (await read(bytes, options))?.bytes;

const photo = (parts: PhotoParts) => plain(photoBytes(parts));

/** A number as four bytes. */
const four = (value: number, littleEndian = false): number[] => {
  const bytes = [value >> 24, value >> 16, value >> 8, value].map(
    byte => byte & 0xff
  );
  return littleEndian ? bytes.reverse() : bytes;
};

describe('withoutMetadata', () => {
  describe('of a JPEG', () => {
    it.each([
      ['the camera', exifSegment()],
      ['a photo program', jpegSegment(0xe1, 'http://ns.adobe.com/xap/1.0/\0')],
      ['a press agency', jpegSegment(0xed, 'Photoshop 3.0\0', 'Baker Street')],
      ['a maker of phones', jpegSegment(0xe4, 'Baker Street')],
      ['the list of appended images', jpegSegment(0xe2, 'MPF\0', [1, 2])],
      ['a comment', jpegSegment(0xfe, 'Baker Street')],
    ])('takes out what stands beside the picture: %s', async (_, note) => {
      const segments = [JFIF, COLORS, ADOBE, TABLE];

      expect(await photo({ segments: [note, ...segments] })).toEqual(
        photoBytes({ segments })
      );
      expect(await photo({ segments: [...segments, note] })).toEqual(
        photoBytes({ segments })
      );
    });

    it('cuts off what a phone appends, such as a film', async () => {
      const parts = { segments: [TABLE] };

      expect(
        await photo({ ...parts, after: 'ftypmp42, filmed in Baker Street' })
      ).toEqual(photoBytes(parts));
    });

    it('keeps every pass of a picture that is drawn in several', async () => {
      const secondPass = [
        ...jpegSegment(0xc4, [16, 0]),
        ...jpegSegment(0xda, [1, 1, 0, 1, 5, 0]),
      ];
      const parts = {
        pixels: [7, 0xff, 0, ...secondPass, 8, 0xff, 0, 9, 0xff],
      };

      expect(await photo({ ...parts, orientation: 1, after: '!' })).toEqual(
        photoBytes(parts)
      );
    });

    it('takes out notes that stand between two passes', async () => {
      const secondPass = jpegSegment(0xda, [1, 1, 0, 1, 5, 0]);
      const passes = (...between: number[][]) =>
        photoBytes({
          pixels: [7, 0xff, 0, ...between.flat(), ...secondPass, 8],
        });
      const notes = [exifSegment(), jpegSegment(0xfe, 'Baker Street')];

      expect(await plain(passes(notes[0], TABLE, notes[1]))).toEqual(
        passes(TABLE)
      );
      // Also when the file breaks off within them
      const start = passes().slice(0, -secondPass.length - 3);
      for (const missing of [1, 11, 13, 14]) {
        const cutOff = [...start, ...notes[1].slice(0, -missing)];
        expect(await plain(cutOff)).toEqual(start);
      }
    });

    it.each([2, 3, 4, 5, 6, 7, 8])(
      'keeps nothing but how to turn a photo on its side (%i)',
      async orientation => {
        const onlyTurned = jpegSegment(
          ...[0xe1, 'Exif\0\0', 'MM', [0, 42], four(8), [0, 1]],
          ...[[0x01, 0x12, 0, 3], four(1), [0, orientation, 0, 0], four(0)]
        );
        const expected = {
          bytes: photoBytes({ segments: [onlyTurned, JFIF] }),
          isTurned: true,
        };

        const parts = { orientation, segments: [JFIF] };
        expect(await read(photoBytes(parts))).toEqual(expected);
        expect(
          await read(photoBytes({ ...parts, littleEndian: true }))
        ).toEqual(expected);
        // Nothing more happens to a photo that was stored this way
        expect(await read(expected.bytes)).toEqual(expected);
      }
    );

    it.each([0, 1, 9])(
      'knows an upright photo, however its numbers are written (%i)',
      async orientation => {
        const expected = { bytes: photoBytes(), isTurned: false };
        const segments = [exifSegment(orientation)];

        expect(await read(photoBytes({ segments }))).toEqual(expected);
        segments[0] = exifSegment(orientation, true);
        expect(await read(photoBytes({ segments }))).toEqual(expected);
      }
    );

    it.each([
      ['are missing', jpegSegment(0xe1, 'Exif')],
      ['point to nowhere', jpegSegment(0xe1, 'Exif\0\0MM\0*', four(99_999))],
      ['point to other ones', jpegSegment(0xe1, 'Exif\0\0MM\0*', four(26))],
    ])('takes a photo for upright when its notes %s', async (_, notes) => {
      const segments = [notes, exifSegment(6)];

      expect(await read(photoBytes({ segments }))).toEqual({
        bytes: photoBytes(),
        isTurned: false,
      });
    });

    const whole = photoBytes({ orientation: 1, segments: [TABLE] });
    const kept = photoBytes({ segments: [TABLE] });

    it('keeps what there is of one that was cut off', async () => {
      expect(await plain(whole.slice(0, -2))).toEqual(kept.slice(0, -2));
      expect(await plain(whole.slice(0, -1))).toEqual(kept.slice(0, -1));
    });

    it('reads one whose segments are filled up', async () => {
      const filled = [...whole.slice(0, 2), 0xff, 0xff, ...whole.slice(2)];

      expect(await plain(filled)).toEqual(kept);
    });

    it.each([
      ['the pixels are missing', whole.slice(0, 40)],
      ['only the start is there', whole.slice(0, 2)],
      [
        // Read as a segment, it would be an empty comment
        'there is something between two segments',
        [...whole.slice(0, 2), 0, 0xfe, 0, 2, ...whole.slice(2)],
      ],
    ])('leaves one it cannot read to be drawn anew: %s', async (_, bytes) => {
      expect(await read(bytes)).toBeNull();
    });
  });

  describe('of a PNG', () => {
    const chunk = (name: string, ...content: Bytes[]) => {
      const bytes = content.flatMap(bytesOf);
      return [...four(bytes.length), ...bytesOf(name), ...bytes, 1, 2, 3, 4];
    };
    const png = (...chunks: number[][]) => [
      ...bytesOf('\x89PNG\r\n\x1a\n'),
      ...chunk('IHDR', four(80), four(60), [8, 6, 0, 0, 0]),
      ...chunks.flat(),
      ...chunk('IDAT', 'pixels'),
      ...chunk('IEND'),
    ];
    const SHOWN = [chunk('iCCP', 'Display P3'), chunk('acTL', four(2))];
    const CAMERA = chunk('eXIf', cameraNotes());
    const PROGRAM = chunk('iTXt', 'XML:com.adobe.xmp\0', 'Baker Street');
    const OTHER = chunk('zTXt', 'Raw profile type exif\0', 'Baker Street');
    const PROMPT = chunk('tEXt', 'parameters\0', 'the murderer, at night');

    it.each([
      ['a camera', CAMERA],
      ['a photo program', PROGRAM],
      ['another one', OTHER],
      ['the maker of an AI image', PROMPT],
      ['a clock', chunk('tIME', [7, 234, 12, 24, 17, 9, 0])],
    ])('takes out what stands beside the picture: %s', async (_, note) => {
      expect(await plain(png(note, ...SHOWN))).toEqual(png(...SHOWN));
    });

    it('can keep the texts of other programs', async () => {
      const image = png(CAMERA, PROGRAM, OTHER, PROMPT, ...SHOWN);

      expect(await plain(image, { keepTexts: true })).toEqual(
        png(PROMPT, ...SHOWN)
      );
    });

    it('cuts off the rest of a larger picture', async () => {
      const cropped = [...png(), ...chunk('IDAT', 'Baker Street')];

      expect(await plain(cropped)).toEqual(png());
    });

    it('keeps what there is of one that was cut off', async () => {
      expect(await plain(png(CAMERA).slice(0, -20))).toEqual(
        png().slice(0, -20)
      );
    });

    it('takes out a signature that no longer fits the file', async () => {
      const signature = chunk('caBX', 'jumb c2pa');

      expect(await plain(png(signature))).toEqual(png(signature));
      expect(await plain(png(signature, CAMERA))).toEqual(png());
    });

    it('keeps nothing but how to turn one on its side', async () => {
      const turned = await read(png(PROMPT, chunk('eXIf', cameraNotes(6))));
      const notes = [
        ...[...four(26), ...bytesOf('eXIfMM'), 0, 42, ...four(8), 0, 1],
        ...[0x01, 0x12, 0, 3, ...four(1), 0, 6, 0, 0, ...four(0)],
        ...four(0xd6674b69),
      ];
      const header = 8 + 25;

      expect(turned).toEqual({
        bytes: [...png().slice(0, header), ...notes, ...png().slice(header)],
        isTurned: true,
      });
      // Nothing more happens to one that was stored this way
      expect(await read(turned!.bytes)).toEqual(turned);
    });

    it('is stored with its prompt and without the notes', async () => {
      const stored = await imageToStore(blobOf(png(CAMERA, PROMPT)));

      expect([...new Uint8Array(await stored.arrayBuffer())]).toEqual(
        png(PROMPT)
      );
    });

    it('is stored without the notes also when it lies on its side', async () => {
      const image = blobOf(png(chunk('eXIf', cameraNotes(6)), PROMPT));
      const stored = await imageToStore(image);
      const bytes = [...new Uint8Array(await stored.arrayBuffer())];
      const letters = String.fromCodePoint(...bytes);

      expect(letters).toContain('eXIfMM');
      expect(letters).toContain('the murderer');
      expect(letters).not.toContain('ACME');
    });
  });

  describe('of a WebP', () => {
    const chunk = (name: string, ...content: Bytes[]) => {
      const bytes = content.flatMap(bytesOf);
      const filling = bytes.length % 2 ? [0] : [];
      return [
        ...bytesOf(name),
        ...four(bytes.length, true),
        ...bytes,
        ...filling,
      ];
    };
    const webp = (...chunks: number[][]) => {
      const bytes = [...bytesOf('WEBP'), ...chunks.flat()];
      return [...bytesOf('RIFF'), ...four(bytes.length, true), ...bytes];
    };
    /** Transparent, with colours of its own, and perhaps with notes. */
    const header = (notes = 0) =>
      chunk('VP8X', [0b110000 | notes, 0, 0, 0, 79, 0, 0, 59, 0, 0]);
    const PIXELS = [chunk('ICCP', 'Display P3'), chunk('VP8L', 'pixels!')];
    const CAMERA = chunk('EXIF', cameraNotes());
    const PROGRAM = chunk('XMP ', 'Baker Street 221');

    it('takes out what stands beside the picture', async () => {
      expect(
        await plain(webp(header(0b1100), ...PIXELS, CAMERA, PROGRAM))
      ).toEqual(webp(header(), ...PIXELS));
    });

    it('cuts off what comes after the end', async () => {
      const parts = [chunk('VP8L', 'pixels!')];

      expect(await plain([...webp(...parts), ...PROGRAM])).toEqual(
        webp(...parts)
      );
    });

    it('takes out a signature that no longer fits the file', async () => {
      const signature = chunk('C2PA', 'jumb c2pa');
      const signed = [...PIXELS, signature];

      expect(await plain(webp(header(), ...signed))).toEqual(
        webp(header(), ...signed)
      );
      expect(await plain(webp(header(0b1000), ...signed, CAMERA))).toEqual(
        webp(header(), ...PIXELS)
      );
    });

    it('keeps nothing but how to turn one on its side', async () => {
      const camera = chunk('EXIF', cameraNotes(8, true));
      const onlyTurned = chunk(
        ...['EXIF', 'MM', [0, 42], four(8), [0, 1]],
        ...[[0x01, 0x12, 0, 3], four(1), [0, 8, 0, 0], four(0)]
      );
      const expected = {
        bytes: webp(header(0b1000), ...PIXELS, onlyTurned),
        isTurned: true,
      };

      expect(
        await read(webp(header(0b1100), ...PIXELS, camera, PROGRAM))
      ).toEqual(expected);
      expect(await read(expected.bytes)).toEqual(expected);
    });
  });

  it.each([
    ['a JPEG', photoBytes({ segments: [JFIF, COLORS] })],
    ['a JPEG that says who made it', photoBytes({ segments: [CREDENTIALS] })],
    ['a GIF', bytesOf('GIF89a, and a picture')],
    ['the first byte of a JPEG', [0xff]],
    ['nothing', []],
  ])('gives back an image without notes itself: %s', async (_, bytes) => {
    const image = blobOf(bytes);

    expect(await withoutMetadata(image)).toEqual({ image, isTurned: false });
    expect((await withoutMetadata(image))?.image).toBe(image);
  });

  it('takes out a signature that no longer fits the file', async () => {
    expect(
      await photo({ orientation: 1, segments: [CREDENTIALS, JFIF] })
    ).toEqual(photoBytes({ segments: [JFIF] }));
  });

  it('keeps the type', async () => {
    const image = blobOf(photoBytes({ orientation: 1 }), 'image/jpeg');

    expect((await withoutMetadata(image))?.image.type).toBe('image/jpeg');
  });

  it('passes on an error of the browser', async () => {
    const image = blobOf(photoBytes());
    image.arrayBuffer = () => Promise.reject(new Error('The file is gone'));

    await expect(withoutMetadata(image)).rejects.toThrow('The file is gone');
  });
});
