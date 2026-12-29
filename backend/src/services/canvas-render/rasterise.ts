import { initWasm, Resvg, type ResvgRenderOptions } from '@resvg/resvg-wasm';
import { canvasRenderAssets } from './assets';

export class CanvasRenderUnavailableError extends Error {
  constructor() {
    super('Rendering is not available on this server.');
    this.name = 'CanvasRenderUnavailableError';
  }
}

let wasmReady: Promise<void> | null = null;

/** Load the rasteriser once per process; a failed load can be tried again. */
export function ensureRasteriser(): Promise<void> {
  const assets = canvasRenderAssets();
  if (!assets) throw new CanvasRenderUnavailableError();
  wasmReady ??= assets
    .wasm()
    .then((wasm) => initWasm(wasm))
    .catch((error: unknown) => {
      wasmReady = null;
      throw error;
    });
  return wasmReady;
}

/**
 * WebAssembly memory is not garbage collected, so what resvg takes has to be
 * freed by hand. After a crash it cannot be, and the error that says so would
 * hide the one that tells what went wrong.
 */
function free(taken: { free(): void }): void {
  try {
    taken.free();
  } catch {
    // The crash itself is on its way to the caller
  }
}

/** Draw an SVG to a PNG with resvg, once {@link ensureRasteriser} has loaded it. */
export function rasterise(svg: string, options?: ResvgRenderOptions): Uint8Array {
  const tree = new Resvg(svg, options);
  try {
    const drawn = tree.render();
    try {
      return drawn.asPng();
    } finally {
      free(drawn);
    }
  } finally {
    free(tree);
  }
}

/**
 * The size an SVG gives itself, or null when resvg cannot read it: it leaves a
 * gap for one that is embedded, and says nothing.
 */
export function readSvgSize(data: Uint8Array): { width: number; height: number } | null {
  try {
    const tree = new Resvg(data);
    const { width, height } = tree;
    tree.free();
    return { width, height };
  } catch {
    return null;
  }
}

/** An image as an SVG embeds it. */
export function dataUri(mimeType: string, bytes: Uint8Array): string {
  return `data:${mimeType};base64,${Buffer.from(bytes).toString('base64')}`;
}
