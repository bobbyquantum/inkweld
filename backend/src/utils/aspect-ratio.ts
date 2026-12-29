/** The sizes of images, for services that ask for a shape instead of pixels. */

/** The aspect ratios that services name. */
const NAMED_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '21:9', '9:21', '3:2', '2:3'];

/**
 * Parse an aspect-ratio size string: "16:9@4K", "1:1@512sq", "2.35:1@2k" or a
 * bare ratio ("16:9", no resolution). Returns null for pixel sizes and "auto".
 */
export function parseAspectRatioSize(size: string): { ratio: string; resolution?: string } | null {
  const match = /^(\d+(?:\.\d+)?:\d+(?:\.\d+)?)(?:@([A-Za-z0-9]+))?$/.exec(size);
  if (!match) return null;
  return match[2] ? { ratio: match[1], resolution: match[2] } : { ratio: match[1] };
}

/** The named aspect ratio that comes closest to these pixels. */
export function nearestAspectRatio(width: number, height: number): string {
  const distance = (name: string) => {
    const [w, h] = name.split(':').map(Number);
    return Math.abs(width / height - w / h);
  };
  return NAMED_RATIOS.reduce(
    (best, name) => (distance(name) < distance(best) ? name : best),
    NAMED_RATIOS[0]
  );
}

/** The shape of any size, or undefined when it names none ("auto"). */
export function aspectRatioOf(size: string): string | undefined {
  const [, width, height] = /^(\d+)x(\d+)$/.exec(size) ?? [];
  if (width) return nearestAspectRatio(Number(width), Number(height));
  return parseAspectRatioSize(size)?.ratio;
}
