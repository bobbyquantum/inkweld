/**
 * Draws a canvas to a PNG on the server, for agents with no browser. Konva, which
 * draws canvases in the app, needs a browser's 2D context, so this goes through
 * the shared SVG builder and rasterises the result with resvg, which runs as
 * WebAssembly on every runtime we support.
 *
 * It is a close preview rather than a pixel match: same fonts and spacing, but
 * not the same kerning or antialiasing as a browser, so a line very close to
 * its width can break differently.
 */

import {
  buildSvgDocument,
  type CanvasContents,
  canvasLayoutWarnings,
  type CanvasObject,
  canvasObjectsShown,
  canvasPinLabel,
  type CanvasRenderPlan,
  type CanvasText,
  canvasTextFont,
  LIGHT_PAGE,
} from '@inkweld/canvas';
import { canvasRenderAssets } from './assets';
import { CanvasFontSet, fontSubstitutionWarning, readFontPack } from './font-set';
import { type CanvasMediaSource, loadCanvasImages } from './images';
import { CanvasRenderUnavailableError, ensureRasteriser, rasterise } from './rasterise';

let fontPackReady: Promise<ReturnType<typeof readFontPack>> | null = null;

function loadFontPack(): Promise<ReturnType<typeof readFontPack>> {
  const assets = canvasRenderAssets();
  if (!assets) throw new CanvasRenderUnavailableError();
  fontPackReady ??= assets
    .fontPack()
    .then(readFontPack)
    .catch((error: unknown) => {
      fontPackReady = null;
      throw error;
    });
  return fontPackReady;
}

/** A font set for measuring, before anything is drawn. */
export async function loadCanvasFontSet(): Promise<CanvasFontSet> {
  const { entries, faces } = await loadFontPack();
  return new CanvasFontSet(entries, faces);
}

/** What in the text shown this font set cannot show as it is stored. */
function textWarnings(objects: readonly CanvasObject[], fonts: CanvasFontSet): string[] {
  const warnings = new Set<string | null>();
  for (const obj of objects) {
    const name = obj.name ?? obj.id;
    if (obj.type === 'text') {
      warnings.add(fontSubstitutionWarning(fonts, obj.fontFamily));
      warnings.add(missingCharactersWarning(fonts, `Text "${name}"`, obj));
    } else if (obj.type === 'pin') {
      warnings.add(missingCharactersWarning(fonts, `Pin "${name}"`, canvasPinLabel(obj)));
    }
  }
  return [...warnings].filter((warning) => warning !== null);
}

function missingCharactersWarning(
  fonts: CanvasFontSet,
  name: string,
  text: CanvasText | null
): string | null {
  const missing = text ? fonts.missingCharacters(text.text, canvasTextFont(text)) : [];
  if (missing.length === 0) return null;
  return `${name} has characters the server's fonts lack (${missing.slice(0, 8).join(' ')}), which show as boxes here. The app falls back to the viewer's fonts for them.`;
}

export interface CanvasRenderResult {
  png: Uint8Array;
  warnings: string[];
}

export async function renderCanvasToPng(
  contents: CanvasContents,
  plan: CanvasRenderPlan,
  fonts: CanvasFontSet,
  media: CanvasMediaSource
): Promise<CanvasRenderResult> {
  await ensureRasteriser();
  // Nothing else needs drawing, and an image left in would be embedded in the
  // SVG, however far off the area it was.
  const shown = canvasObjectsShown(contents, plan.region, fonts.measure);
  const images = await loadCanvasImages(shown, media, plan);

  const svg = buildSvgDocument(
    {
      layers: contents.layers,
      objects: shown,
      background: contents.background ?? LIGHT_PAGE.background,
    },
    plan.region,
    {
      measureText: fonts.measure,
      mapFontFamily: (family) => fonts.rasteriserFamily(family),
      resolveImage: images.resolve,
      imageSize: images.sizeOf,
      shown: plan.region,
    }
  );

  const warnings = [
    ...canvasLayoutWarnings(contents, plan, fonts.measure),
    ...textWarnings(shown, fonts),
    ...images.warnings,
  ];

  // Every family in the SVG is one of ours, so this is only a safety net. Read
  // before the list of faces: reading it is what loads its face.
  const defaultFontFamily = fonts.rasteriserFamily('');
  const png = rasterise(svg, {
    fitTo:
      plan.width >= plan.height
        ? { mode: 'width', value: plan.width }
        : { mode: 'height', value: plan.height },
    font: { fontBuffers: fonts.usedFaces(), defaultFontFamily },
  });
  return { png, warnings };
}
