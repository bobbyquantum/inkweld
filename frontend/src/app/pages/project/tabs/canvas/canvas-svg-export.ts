import {
  buildSvgDocument,
  type CanvasFontSpec,
  type CanvasImage,
  canvasObjectsShown,
  type ImageSize,
  type MeasuredText,
  type SvgExportRegion,
  type SvgImagePart,
  type SvgOptions,
  type SvgSource,
  type TextMeasurer,
} from '@inkweld/canvas';

export { buildSvgDocument, type SvgExportRegion } from '@inkweld/canvas';

/**
 * Measure text with the browser's own fonts, as the canvas does, so an
 * exported SVG wraps where the canvas wraps. Null without a 2D context, in
 * which case the SVG builder falls back to an estimate.
 */
export function browserTextMeasurer(): TextMeasurer | undefined {
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return undefined;
  return (text: string, font: CanvasFontSpec): MeasuredText => {
    const style = font.italic ? 'italic' : 'normal';
    const weight = font.bold ? 'bold' : 'normal';
    context.font = `${style} ${weight} ${font.size}px "${font.family}"`;
    const metrics = context.measureText(text);
    return {
      width: metrics.width,
      ascent: metrics.fontBoundingBoxAscent ?? font.size * 0.8,
      descent: metrics.fontBoundingBoxDescent ?? font.size * 0.2,
    };
  };
}

/** The options for an SVG this browser makes. */
export function browserSvgOptions(): SvgOptions {
  return { measureText: browserTextMeasurer() };
}

/**
 * The canvas with only the objects that show in a region, so that a cropped
 * file does not carry the text and images that were cropped away.
 */
export function croppedToRegion<T extends SvgSource>(
  config: T,
  region: SvgExportRegion
): T {
  const { measureText } = browserSvgOptions();
  return {
    ...config,
    objects: canvasObjectsShown(config, region, measureText),
  };
}

/** The images an exported file carries, so it shows them wherever it is opened. */
export interface EmbeddedImages {
  /** Whole images as data URLs, by source. */
  readonly whole: ReadonlyMap<string, string>;
  /**
   * What shows of the images that the export cuts, by object. Null when that
   * could not be made; the whole image is never used instead.
   */
  readonly parts: ReadonlyMap<string, SvgImagePart | null>;
  /** The sizes of files that have to be known to draw them, by source. */
  readonly sizes: ReadonlyMap<string, ImageSize>;
}

/**
 * Export the canvas config as an SVG file download.
 * Handles blob creation and browser download trigger.
 *
 * An image that `embedded` lacks falls back to the builder's default.
 */
export function downloadSvg(
  config: SvgSource,
  elementName: string,
  region?: SvgExportRegion,
  embedded?: EmbeddedImages
): void {
  const svgContent = buildSvgDocument(config, region, {
    ...browserSvgOptions(),
    resolveImage: (src: string, image: CanvasImage) => {
      const part = embedded?.parts.get(image.id);
      if (part !== undefined) return part;
      return (
        embedded?.whole.get(src) ?? (src.startsWith('media:') ? null : src)
      );
    },
    imageSize: (src: string) => embedded?.sizes.get(src),
  });
  const blob = new Blob([svgContent], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${elementName}.svg`;
  a.click();
  URL.revokeObjectURL(url);
}
