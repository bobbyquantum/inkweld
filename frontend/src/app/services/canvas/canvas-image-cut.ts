import {
  type CanvasImage,
  type CanvasImageCrop,
  canvasImageCrop,
  type CanvasRect,
  type ImageSize,
  type SvgImagePart,
} from '@inkweld/canvas';
import { blobToDataUrl } from '@utils/base64-utils';
import { loadPicture } from '@utils/draw-image-part';

import { clampPixelRatio, MAX_EXPORT_PIXELS } from './canvas-raster';

/** JPEG quality for a cut photo: hard to tell from the original. */
const CUT_JPEG_QUALITY = 0.95;

/** The most pixels each try may use. Phones refuse what computers can do. */
const PIXEL_LIMITS = [MAX_EXPORT_PIXELS, 16_000_000];

/** Pixels per canvas unit for a drawing (SVG), which has none of its own. */
const VECTOR_DENSITY = 2;

/** Hides the colours of what doesn't show but still casts a shadow. */
const HIDDEN_COLOR = '#808080';

/**
 * Cut an image file to what shows of it in a region, for each object that uses
 * it. An object that shows the whole file is not in the result; one whose part
 * can't be made is there with null, so nobody exports the whole file instead.
 */
export async function cutImages(
  url: string,
  mimeType: string,
  objects: readonly CanvasImage[],
  region: CanvasRect
): Promise<Map<string, SvgImagePart | null>> {
  const parts = new Map<string, SvgImagePart | null>();
  let picture: HTMLImageElement;
  try {
    picture = await loadPicture(url);
  } catch {
    for (const object of objects) parts.set(object.id, null);
    return parts;
  }

  const size = { width: picture.naturalWidth, height: picture.naturalHeight };
  for (const object of objects) {
    const crop = canvasImageCrop(object, region, size);
    if (!crop) continue;
    if (crop.source.width === 0 || crop.source.height === 0) {
      // Only the empty strip beside a picture that fits inside its box shows
      parts.set(object.id, { href: '', ...crop.placed });
      continue;
    }
    const density =
      mimeType === 'image/svg+xml' ? vectorDensity(object, crop) : 1;
    const href = await cutPicture(picture, mimeType, crop, density);
    parts.set(object.id, href ? { href, ...crop.placed } : null);
  }
  return parts;
}

/** The size of an image file, or null when it can't be read. */
export async function imageFileSize(url: string): Promise<ImageSize | null> {
  try {
    const picture = await loadPicture(url);
    return { width: picture.naturalWidth, height: picture.naturalHeight };
  } catch {
    return null;
  }
}

/** How far to enlarge a drawing so that it stays sharp once it is pixels. */
function vectorDensity(object: CanvasImage, crop: CanvasImageCrop): number {
  const { source, placed } = crop;
  const across = (placed.width * Math.abs(object.scaleX)) / (source.width || 1);
  const down = (placed.height * Math.abs(object.scaleY)) / (source.height || 1);
  return Math.max(1, Math.max(across, down) * VECTOR_DENSITY);
}

async function cutPicture(
  picture: HTMLImageElement,
  mimeType: string,
  crop: CanvasImageCrop,
  density: number
): Promise<string | null> {
  const { source } = crop;
  for (const limit of PIXEL_LIMITS) {
    const byLimit = Math.sqrt(limit / (source.width * source.height));
    const ratio = Math.min(clampPixelRatio(source, density), byLimit);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.width * ratio));
    canvas.height = Math.max(1, Math.round(source.height * ratio));
    try {
      const blob = await drawCut(canvas, picture, mimeType, crop);
      if (blob) return await blobToDataUrl(blob);
    } catch {
      // Too large for this browser: try a smaller one
    } finally {
      // Safari keeps a canvas's memory until the canvas is emptied
      canvas.width = 0;
      canvas.height = 0;
    }
  }
  return null;
}

function drawCut(
  canvas: HTMLCanvasElement,
  picture: HTMLImageElement,
  mimeType: string,
  { source, shown, outline }: CanvasImageCrop
): Promise<Blob | null> {
  const context = canvas.getContext('2d');
  if (!context) return Promise.resolve(null);
  const { width, height } = canvas;
  const visible = new Path2D();
  for (const { x, y } of shown) {
    visible.lineTo(
      ((x - source.x) * width) / source.width,
      ((y - source.y) * height) / source.height
    );
  }
  visible.closePath();

  if (!outline) context.clip(visible);
  context.drawImage(
    picture,
    source.x,
    source.y,
    source.width,
    source.height,
    0,
    0,
    width,
    height
  );
  if (outline) {
    // Keep the shape of what is hidden, for the shadow, and not its colours
    visible.rect(0, 0, width, height);
    context.globalCompositeOperation = 'source-atop';
    context.fillStyle = HIDDEN_COLOR;
    context.fill(visible, 'evenodd');
  }

  // A photo stays a JPEG, or the cut could be larger than the original
  const type = mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  return new Promise(resolve => {
    canvas.toBlob(resolve, type, CUT_JPEG_QUALITY);
  });
}
