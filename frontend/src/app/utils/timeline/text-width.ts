const cache = new Map<string, number>();
const CACHE_LIMIT = 5000;
let context: CanvasRenderingContext2D | null | undefined;

/** Width of `text` in pixels in the given CSS font, estimated without a canvas. */
export function textWidth(text: string, font: string): number {
  const key = `${font}\n${text}`;
  const known = cache.get(key);
  if (known !== undefined) return known;
  if (context === undefined) context = createContext();
  let width = text.length * 7;
  if (context) {
    context.font = font;
    width = context.measureText(text).width || width;
  }
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(key, width);
  return width;
}

function createContext(): CanvasRenderingContext2D | null {
  try {
    return document.createElement('canvas').getContext('2d');
  } catch {
    return null;
  }
}
