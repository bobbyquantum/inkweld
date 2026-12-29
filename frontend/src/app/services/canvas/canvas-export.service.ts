import { inject, Injectable } from '@angular/core';
import { forEachConcurrent } from '@inkweld/async';
import {
  hasPictureCorners,
  type ImageSize,
  mayHideImagePart,
  type SvgImagePart,
} from '@inkweld/canvas';
import {
  type CanvasConfig,
  type CanvasFrame,
  type CanvasImage,
  canvasSizeFrame,
} from '@models/canvas.model';
import { CanvasService } from '@services/canvas/canvas.service';
import { CanvasRendererService } from '@services/canvas/canvas-renderer.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { dataUrlToBlob as inlineImage } from '@services/publish/epub-utils';
import { imageForReaders } from '@services/publish/publish-image';
import { blobToDataUrl } from '@utils/base64-utils';
import type Konva from 'konva';

import {
  croppedToRegion,
  downloadSvg,
  type EmbeddedImages,
  type SvgExportRegion,
} from '../../pages/project/tabs/canvas/canvas-svg-export';
import { layersContentBounds } from './canvas-bounds';
import { cutImages, imageFileSize } from './canvas-image-cut';
import {
  clampPixelRatio,
  dataUrlToBlob,
  type RasterOptions,
  renderStageRegion,
} from './canvas-raster';

/** A rectangular export region in canvas world coordinates. */
export type ExportRect = SvgExportRegion;

/** Padding around fitted whole-area exports, in canvas units. */
const EXPORT_PAD = 20;

/** How many images are read at once for an SVG export. */
const IMAGE_CONCURRENCY = 4;

/** How long one image may take to load before the export goes on without it. */
const IMAGE_TIMEOUT_MS = 15_000;

/**
 * Whether a file could be an image: it says so, or doesn't say what it is. A
 * server can answer a missing file with a web page instead.
 */
function mayBeImage(blob: Blob): boolean {
  return (
    blob.type === '' ||
    blob.type === 'application/octet-stream' ||
    blob.type.startsWith('image/')
  );
}

/**
 * Component-scoped service that exports the active canvas as PNG (1x/2x/3x)
 * or SVG. Operates on the renderer's current Konva stage.
 *
 * "Whole area" exports cover the canvas size when one is set, and otherwise
 * fit around all visible content; individual frames (canvas size or crops)
 * export exactly their rect.
 */
@Injectable()
export class CanvasExportService {
  private readonly renderer = inject(CanvasRendererService);
  private readonly canvasService = inject(CanvasService);
  private readonly projectState = inject(ProjectStateService);

  /**
   * The canvas size, or without one the bounds of all visible content; null for
   * an empty canvas.
   */
  private wholeAreaRect(): ExportRect | null {
    const config = this.canvasService.activeConfig();
    const page = canvasSizeFrame(config?.frames);
    if (page) return page;
    if (!config || config.objects.length === 0) return null;

    // Measured from the rendered nodes (rotation, auto-sized text and hidden
    // layers included); pins live on the annotations overlay.
    const bounds = layersContentBounds([
      ...this.renderer.konvaLayers.values(),
      this.renderer.annotationsLayer,
    ]);
    if (!bounds) return null;
    return {
      x: bounds.x - EXPORT_PAD,
      y: bounds.y - EXPORT_PAD,
      width: bounds.width + EXPORT_PAD * 2,
      height: bounds.height + EXPORT_PAD * 2,
    };
  }

  /** Largest pixel ratio (≤ requested) that keeps the output renderable. */
  static clampPixelRatio(rect: ExportRect, requested: number): number {
    return clampPixelRatio(rect, requested);
  }

  /**
   * Export the whole canvas as a PNG: the canvas size, else fitted around all
   * visible content, or the current viewport when the canvas is empty.
   */
  exportAsPng(filename: string, pixelRatio = 2): boolean {
    const rect = this.wholeAreaRect() ?? this.viewportRect();
    if (!rect) return false;
    const dataUrl = this.regionDataUrl(rect, { pixelRatio });
    if (!dataUrl) return false;
    CanvasExportService.download(dataUrl, `${filename}.png`);
    return true;
  }

  /** Export the whole canvas as a high-resolution PNG (pixelRatio 3). */
  exportAsHighResPng(filename: string): boolean {
    return this.exportAsPng(`${filename}-highres`, 3);
  }

  /** Export the canvas size, else all the visible content, as an SVG. */
  async exportAsSvg(filename: string): Promise<void> {
    const config = this.canvasService.activeConfig();
    if (!config) return;
    await this.saveSvg(config, filename, canvasSizeFrame(config.frames));
  }

  /** Export one frame's region as a PNG download. */
  exportFrameAsPng(frame: CanvasFrame, pixelRatio = 1): boolean {
    const dataUrl = this.regionDataUrl(frame, { pixelRatio });
    if (!dataUrl) return false;
    const suffix = pixelRatio > 1 ? `@${pixelRatio}x` : '';
    CanvasExportService.download(dataUrl, `${frame.name}${suffix}.png`);
    return true;
  }

  /** Export one frame's region as an SVG download. */
  async exportFrameAsSvg(frame: CanvasFrame): Promise<void> {
    const config = this.canvasService.activeConfig();
    if (!config) return;
    await this.saveSvg(config, frame.name, frame);
  }

  /** Save an SVG that holds only what shows in the region, if there is one. */
  private async saveSvg(
    config: CanvasConfig,
    name: string,
    region?: ExportRect
  ): Promise<void> {
    const shown = region ? croppedToRegion(config, region) : config;
    const images = await this.embeddedImages(shown, region);
    downloadSvg(shown, name, region, images);
  }

  /**
   * The canvas's images as data URLs by source, since an SVG file cannot reach
   * the project's media. One that cannot be read is left out, and one that the
   * region cuts is cut in the file too.
   */
  private async embeddedImages(
    config: CanvasConfig,
    region?: ExportRect
  ): Promise<EmbeddedImages> {
    const bySource = new Map<string, CanvasImage[]>();
    for (const object of config.objects) {
      if (object.type !== 'image') continue;
      const sharing = bySource.get(object.src);
      if (sharing) sharing.push(object);
      else bySource.set(object.src, [object]);
    }
    const embedded = {
      whole: new Map<string, string>(),
      parts: new Map<string, SvgImagePart | null>(),
      sizes: new Map<string, ImageSize>(),
    };
    // Another project can be opened while the images are still being read.
    const project = this.projectState.project();
    await forEachConcurrent(
      [...bySource],
      IMAGE_CONCURRENCY,
      async ([src, images]) => {
        try {
          const url = await this.renderer.resolveImageSrc(src, project);
          if (url) await this.embedImage(url, src, images, embedded, region);
        } catch {
          // Exported as the placeholder the builder draws
        }
      }
    );
    return embedded;
  }

  /** Add one image file to an export: whole, or the parts its objects show. */
  private async embedImage(
    url: string,
    src: string,
    images: readonly CanvasImage[],
    embedded: {
      whole: Map<string, string>;
      parts: Map<string, SvgImagePart | null>;
      sizes: Map<string, ImageSize>;
    },
    region?: ExportRect
  ): Promise<void> {
    const addParts = async (fileUrl: string, type: string): Promise<void> => {
      if (images.some(hasPictureCorners)) {
        const size = await imageFileSize(fileUrl);
        if (size) embedded.sizes.set(src, size);
      }
      if (!region) return;
      const cut = images.filter(image => mayHideImagePart(image, region));
      if (cut.length === 0) return;
      const parts = await cutImages(fileUrl, type, cut, region);
      parts.forEach((part, id) => embedded.parts.set(id, part));
    };

    const addWhole = async (file: Blob): Promise<void> => {
      if (images.every(image => embedded.parts.has(image.id))) return;
      const image = await imageForReaders(file);
      embedded.whole.set(src, await blobToDataUrl(image));
    };

    if (url.startsWith('data:')) {
      await addParts(url, /^data:([^;,]*)/.exec(url)?.[1] ?? '');
      // Without it, the file carries the image as the object does
      const file = inlineImage(url);
      if (file) await addWhole(file);
      return;
    }

    const blob = await this.readImage(url);
    if (!blob) return;
    const blobUrl = URL.createObjectURL(blob);
    try {
      await addParts(blobUrl, blob.type);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
    await addWhole(blob);
  }

  private async readImage(url: string): Promise<Blob | null> {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const blob = await response.blob();
    return mayBeImage(blob) ? blob : null;
  }

  /** Render a region to a Blob (used by the set-as-cover flow). */
  async exportRegionBlob(
    rect: ExportRect,
    pixelRatio = 1,
    options: Omit<RasterOptions, 'pixelRatio'> = {}
  ): Promise<Blob> {
    const dataUrl = this.regionDataUrl(rect, { ...options, pixelRatio });
    if (!dataUrl) throw new Error('Canvas stage is not ready');
    return await dataUrlToBlob(dataUrl);
  }

  /** The visible viewport in world coordinates (an empty canvas export). */
  private viewportRect(): ExportRect | null {
    const stage = this.renderer.stage;
    if (!stage) return null;
    const scale = stage.scaleX() || 1;
    return {
      x: -stage.x() / scale,
      y: -stage.y() / scale,
      width: stage.width() / scale,
      height: stage.height() / scale,
    };
  }

  /**
   * A world-space region as a data URL, without selection chrome and on the
   * canvas's page colour. The page is content, not theme: the export must
   * match what the author saw, whichever theme a viewer's image tool uses.
   */
  private regionDataUrl(
    rect: ExportRect,
    options: RasterOptions
  ): string | null {
    const stage = this.renderer.stage;
    if (!stage) return null;
    const background =
      options.background ?? this.canvasService.activeConfig()?.background;
    return renderStageRegion(
      stage,
      rect,
      { ...options, background },
      this.chromeLayers()
    );
  }

  /** Layers that must never leak into an export. */
  private chromeLayers(): (Konva.Layer | null)[] {
    return [
      this.renderer.selectionLayer,
      this.renderer.previewLayer,
      this.renderer.framesLayer,
      // The on-screen page is repainted by renderStageRegion so the whole
      // export region is covered, not just the frame.
      this.renderer.pageLayer,
    ];
  }

  private static download(dataUrl: string, filename: string): void {
    const link = document.createElement('a');
    link.download = filename;
    link.href = dataUrl;
    link.click();
  }
}
