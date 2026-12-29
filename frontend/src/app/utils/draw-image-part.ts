/** JPEG and WebP quality: hard to tell from the original. */
const QUALITY = 0.92;

/** A photo keeps its type, since as a PNG it would be many times as large. */
const PHOTO_TYPES = new Set(['image/jpeg', 'image/webp']);

export interface PixelSize {
  width: number;
  height: number;
}

/** A part of an image, in the image's own pixels. */
export interface ImagePart extends PixelSize {
  x: number;
  y: number;
}

/** Read an image file, which stands upright then whatever its camera noted. */
export async function loadPicture(url: string): Promise<HTMLImageElement> {
  const picture = new Image();
  picture.src = url;
  await picture.decode();
  if (!picture.naturalWidth || !picture.naturalHeight) {
    throw new Error('The image has no size');
  }
  return picture;
}

/** The size, or the largest one of the same shape that fits into `limit`. */
export function sizeWithin(size: PixelSize, limit: PixelSize): PixelSize {
  const scale = Math.min(
    1,
    limit.width / size.width,
    limit.height / size.height
  );
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
}

/**
 * Draw a part of an image as a file of its own, in the given size. The type is
 * the original's for a photo, and PNG for everything else. Resolves with null
 * when the browser has no room for an image that large.
 */
export async function drawImagePart(
  image: CanvasImageSource,
  part: ImagePart,
  { width, height }: PixelSize,
  type: string
): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;

  context.imageSmoothingQuality = 'high';
  context.drawImage(
    image,
    part.x,
    part.y,
    part.width,
    part.height,
    0,
    0,
    width,
    height
  );
  const drawn = await new Promise<Blob | null>(resolve => {
    const drawnType = PHOTO_TYPES.has(type) ? type : 'image/png';
    canvas.toBlob(resolve, drawnType, QUALITY);
  });
  // Safari keeps a canvas's memory until the canvas is emptied
  canvas.width = 0;
  canvas.height = 0;
  return drawn;
}
