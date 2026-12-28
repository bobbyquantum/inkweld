import { describe, expect, it } from 'vitest';

import {
  exifSegment,
  jpegSegment,
  photoBytes,
  type PhotoParts,
} from '../../testing/photo';
import { withoutPhotoNotes } from './photo-notes';

const JFIF = jpegSegment(0xe0, 'JFIF\0', [1, 1, 0, 0, 1, 0, 1, 0, 0]);
const COLORS = jpegSegment(0xe2, 'ICC_PROFILE\0', [1, 1], 'Display P3');
const ADOBE = jpegSegment(0xee, 'Adobe', [0, 100, 0, 0, 0, 0, 2]);
const TABLE = jpegSegment(0xdb, [0, 16, 11, 10]);

const blobOf = (bytes: readonly number[], type = 'image/jpeg') =>
  new Blob([new Uint8Array(bytes)], { type });

async function plain(bytes: readonly number[]): Promise<number[] | null> {
  const result = await withoutPhotoNotes(blobOf(bytes));
  return result && [...new Uint8Array(await result.arrayBuffer())];
}

const photo = (parts: PhotoParts) => plain(photoBytes(parts));

describe('withoutPhotoNotes', () => {
  it.each([
    ['the camera', exifSegment()],
    ['a photo program', jpegSegment(0xe1, 'http://ns.adobe.com/xap/1.0/\0')],
    ['a press agency', jpegSegment(0xed, 'Photoshop 3.0\0', 'Baker Street')],
    ['a maker of phones', jpegSegment(0xe4, 'Baker Street')],
    ['the list of appended pictures', jpegSegment(0xe2, 'MPF\0', [1, 2])],
    ['a comment', jpegSegment(0xfe, 'Baker Street')],
  ])('takes out what a photo says beside its pixels: %s', async (_, note) => {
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
    const parts = { pixels: [7, 0xff, 0, ...secondPass, 8, 0xff, 0, 9] };

    expect(await photo({ ...parts, orientation: 1, after: '!' })).toEqual(
      photoBytes(parts)
    );
  });

  it.each([2, 3, 4, 5, 6, 7, 8])(
    'leaves a photo that has to be turned to be drawn anew (%i)',
    async orientation => {
      expect(await photo({ orientation })).toBeNull();
      expect(await photo({ orientation, littleEndian: true })).toBeNull();
    }
  );

  it.each([1, 9])(
    'knows an upright photo, however its numbers are written (%i)',
    async orientation => {
      expect(await photo({ orientation })).toEqual(photoBytes());
      expect(await photo({ orientation, littleEndian: true })).toEqual(
        photoBytes()
      );
    }
  );

  const whole = photoBytes({ orientation: 1, segments: [TABLE] });

  it.each([
    ['the end is missing', whole.slice(0, -2)],
    ['the pixels are missing', whole.slice(0, 40)],
    ['only the start is there', whole.slice(0, 2)],
    [
      // Read as a segment, it would be an empty comment
      'there is something between two segments',
      [...whole.slice(0, 2), 0, 0xfe, 0, 2, ...whole.slice(2)],
    ],
    ['a marker is filled up', [...whole.slice(0, 2), 0xff, ...whole.slice(2)]],
    [
      'the notes point to a place after the end',
      photoBytes({
        segments: [
          jpegSegment(0xe1, 'Exif\0\0', 'MM', [0, 42, 0x7f, 0, 0, 0, 0, 0]),
        ],
      }),
    ],
  ])('leaves a photo it cannot read to be drawn anew: %s', async (_, bytes) => {
    expect(await plain(bytes)).toBeNull();
  });

  it.each([
    ['a PNG', [0x89, 0x50, 0x4e, 0x47, 0xff, 0xe1, 0, 4]],
    ['one byte', [0xff]],
    ['nothing', []],
  ])('gives back anything else as it is: %s', async (_, bytes) => {
    const image = blobOf(bytes, 'image/png');

    expect(await withoutPhotoNotes(image)).toBe(image);
  });

  it('keeps the type', async () => {
    const image = blobOf(photoBytes({ orientation: 1 }), 'image/jpeg');

    expect((await withoutPhotoNotes(image))?.type).toBe('image/jpeg');
  });

  it('passes on an error of the browser', async () => {
    const image = blobOf(photoBytes());
    image.arrayBuffer = () => Promise.reject(new Error('The file is gone'));

    await expect(withoutPhotoNotes(image)).rejects.toThrow('The file is gone');
  });
});
