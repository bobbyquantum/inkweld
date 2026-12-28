import { blobToDataUrl } from '@utils/base64-utils';
import {
  drawImagePart,
  loadPicture,
  type PixelSize,
  sizeWithin,
} from '@utils/draw-image-part';
import { withoutMetadata } from '@utils/image-metadata';

import { dataUrlToBlob, detectImageType } from './epub-utils';
import { shrinkImageToJpeg } from './publish-image-shrink';

/** What every phone can draw, and more than a page shows. */
const DRAWN_IMAGE_SIZE: PixelSize = { width: 4096, height: 4096 };

/**
 * A larger image is scaled down for a file that holds its images itself, as a
 * web page or Markdown does. Generated art is often a multi-megabyte PNG.
 */
export const EMBEDDED_IMAGE_BYTES = 512 * 1024;

/**
 * An image as readers get it: without what a camera or a program wrote in the
 * file, such as the place, the date or the prompt of an AI image. A photo that
 * lies on its side is drawn anew, since not every reader turns it.
 */
export async function imageForReaders(image: Blob): Promise<Blob> {
  const plain = await withoutMetadata(image);
  if (plain && !plain.isTurned) return plain.image;
  return (await drawUpright(image)) ?? plain?.image ?? image;
}

/**
 * An image as it goes into the file itself. A small one keeps its format, and
 * so any transparency.
 */
export async function imageForEmbedding(image: Blob): Promise<Blob> {
  const isLarge = image.size > EMBEDDED_IMAGE_BYTES;
  const shrunk = isLarge ? await shrinkImageToJpeg(image) : null;
  return shrunk?.blob ?? imageForReaders(image);
}

/** The same for an image that is kept as text. Any other address stays. */
export async function dataUrlForEmbedding(src: string): Promise<string> {
  const image = dataUrlToBlob(src);
  if (!image) return src;
  const embedded = await imageForEmbedding(image);
  return embedded === image ? src : blobToDataUrl(embedded);
}

/** Null when the browser can't read the image, or has no room to draw it. */
async function drawUpright(image: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(image);
  try {
    const picture = await loadPicture(url);
    const size = {
      width: picture.naturalWidth,
      height: picture.naturalHeight,
    };
    return await drawImagePart(
      picture,
      { x: 0, y: 0, ...size },
      sizeWithin(size, DRAWN_IMAGE_SIZE),
      (await detectImageType(image)) ?? image.type
    );
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
