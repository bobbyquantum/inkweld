/**
 * Works out which part of an image shows in an exported area, so that a file
 * holds only that part. Pure: whoever exports cuts the pixels.
 */

import type { CanvasImage } from './model';
import type { CanvasRect } from './svg';

/** The size of an image file, in its own pixels. */
export interface ImageSize {
  width: number;
  height: number;
}

/** The part of an image file that an export needs. */
export interface CanvasImageCrop {
  /** The part to keep, in whole pixels of the file. Empty if nothing shows. */
  source: CanvasRect;
  /** Where that part goes, in the image's own coordinates. */
  placed: CanvasRect;
  /**
   * The corners of the exported area, in pixels of the file. A turned image
   * shows less than `source`, which is upright: only what is inside shows.
   */
  shown: { x: number; y: number }[];
  /**
   * Whether `source` is the image's full outline, for its shadow to follow.
   * Pixels outside `shown` then need their shape, but not their colours.
   */
  outline: boolean;
}

/** Allows for rounding in turned or resized images. */
const TOLERANCE = 1e-6;

function intersection(a: CanvasRect, b: CanvasRect): CanvasRect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  };
}

const corners = ({ x, y, width, height }: CanvasRect) => [
  { x, y },
  { x: x + width, y },
  { x: x + width, y: y + height },
  { x, y: y + height },
];

/** Where the whole file is drawn, in the image's own coordinates. */
function drawnRect(obj: CanvasImage, file: ImageSize): CanvasRect {
  if (!obj.fit || obj.fit === 'fill') {
    return { x: 0, y: 0, width: obj.width, height: obj.height };
  }
  const scales = [obj.width / file.width, obj.height / file.height];
  const scale = obj.fit === 'cover' ? Math.max(...scales) : Math.min(...scales);
  const width = file.width * scale;
  const height = file.height * scale;
  return {
    x: (obj.width - width) / 2,
    y: (obj.height - height) / 2,
    width,
    height,
  };
}

/** Turns an image's own coordinates into the page's, and back. */
function placement(obj: CanvasImage) {
  const angle = (obj.rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const scaleX = obj.scaleX || 1;
  const scaleY = obj.scaleY || 1;
  return {
    toPage: (p: { x: number; y: number }) => {
      const x = p.x * scaleX;
      const y = p.y * scaleY;
      return { x: obj.x + x * cos - y * sin, y: obj.y + x * sin + y * cos };
    },
    fromPage: (p: { x: number; y: number }) => {
      const x = p.x - obj.x;
      const y = p.y - obj.y;
      return {
        x: (x * cos + y * sin) / scaleX,
        y: (y * cos - x * sin) / scaleY,
      };
    },
  };
}

function fitsInside(obj: CanvasImage, rect: CanvasRect, area: CanvasRect): boolean {
  const { toPage } = placement(obj);
  return corners(rect).every((corner) => {
    const { x, y } = toPage(corner);
    return (
      x >= area.x - TOLERANCE &&
      y >= area.y - TOLERANCE &&
      x <= area.x + area.width + TOLERANCE &&
      y <= area.y + area.height + TOLERANCE
    );
  });
}

/**
 * Whether an area may hide some of an image, going by its box alone. Cheaper
 * than {@link canvasImageCrop}, which needs the size of the file.
 */
export function mayHideImagePart(obj: CanvasImage, area: CanvasRect): boolean {
  const box = { x: 0, y: 0, width: obj.width, height: obj.height };
  return obj.fit === 'cover' || !fitsInside(obj, box, area);
}

/** The part of an image that shows in an area, or null when all of it does. */
export function canvasImageCrop(
  obj: CanvasImage,
  area: CanvasRect,
  file: ImageSize,
): CanvasImageCrop | null {
  const box = { x: 0, y: 0, width: obj.width, height: obj.height };
  const drawn = drawnRect(obj, file);
  const inBox = intersection(drawn, box);
  const cutByBox =
    inBox.width < drawn.width - TOLERANCE || inBox.height < drawn.height - TOLERANCE;
  if (!cutByBox && fitsInside(obj, inBox, area)) return null;

  const pixelWidth = drawn.width / file.width;
  const pixelHeight = drawn.height / file.height;
  // One pixel to spare, or the edge of the export would blend with nothing.
  const spare = Math.max(
    pixelWidth * Math.abs(obj.scaleX || 1),
    pixelHeight * Math.abs(obj.scaleY || 1),
  );
  const { fromPage } = placement(obj);
  const areaCorners = corners({
    x: area.x - spare,
    y: area.y - spare,
    width: area.width + spare * 2,
    height: area.height + spare * 2,
  }).map(fromPage);

  const outline = !!obj.shadow && obj.shadow.opacity !== 0;
  const xs = areaCorners.map((p) => p.x);
  const ys = areaCorners.map((p) => p.y);
  const kept = outline
    ? inBox
    : intersection(inBox, {
        x: Math.min(...xs),
        y: Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
      });

  const source = wholePixels(
    {
      x: (kept.x - drawn.x) / pixelWidth,
      y: (kept.y - drawn.y) / pixelHeight,
      width: kept.width / pixelWidth,
      height: kept.height / pixelHeight,
    },
    file,
  );
  return {
    source,
    placed: {
      x: drawn.x + source.x * pixelWidth,
      y: drawn.y + source.y * pixelHeight,
      width: source.width * pixelWidth,
      height: source.height * pixelHeight,
    },
    shown: areaCorners.map((p) => ({
      x: (p.x - drawn.x) / pixelWidth,
      y: (p.y - drawn.y) / pixelHeight,
    })),
    outline,
  };
}

/** The whole pixels of a file that an area touches. */
function wholePixels(rect: CanvasRect, file: ImageSize): CanvasRect {
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  const x = Math.max(0, Math.floor(rect.x + TOLERANCE));
  const y = Math.max(0, Math.floor(rect.y + TOLERANCE));
  const right = Math.min(file.width, Math.ceil(rect.x + rect.width - TOLERANCE));
  const bottom = Math.min(file.height, Math.ceil(rect.y + rect.height - TOLERANCE));
  return { x, y, width: right - x, height: bottom - y };
}
