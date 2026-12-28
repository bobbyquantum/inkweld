/**
 * Draws canvas contents as an SVG document. The app's SVG export uses it, and
 * the server rasterises its output for `render_canvas`, so what it draws has
 * to match what the canvas draws. Pure: what differs between the two is passed
 * in as {@link SvgOptions}.
 */

import { plainColor } from './color';
import { cssFontFamily } from './font-family';
import {
  canvasGradientBox,
  isGradientFill,
  linearGradientLine,
  parseCssGradient,
  svgEsc,
} from './gradient';
import {
  canvasImageRect,
  hasPictureCorners,
  type ImageSize,
} from './image-crop';
import {
  buildInkOutline,
  buildPathData,
  MAX_RADIUS_RATIO,
  pathHullPoints,
  roundCoords,
} from './ink-stroke';
import { arrowHead, lineInk, MITER_LIMIT } from './line-ink';
import {
  CANVAS_BLEND_MODES,
  type CanvasConfig,
  type CanvasImage,
  type CanvasLayer,
  type CanvasObject,
  type CanvasPath,
  type CanvasPin,
  type CanvasShadow,
  type CanvasShape,
  type CanvasText,
  isBackgroundImage,
} from './model';
import { canvasPinLabel } from './pin';
import {
  type CanvasRect,
  grownRect,
  rectAround,
  rectIntersection,
  rectUnion,
} from './rect';
import {
  estimateTextSize,
  layoutCanvasText,
  type TextMeasurer,
} from './text-layout';

let svgIdCounter = 0;

/** What differs between the places an SVG is drawn. */
export interface SvgOptions {
  /** Measures text, so it wraps as it does on the canvas. Default: estimated. */
  measureText?: TextMeasurer;
  /** The family to name for a font, when the reader has another one. */
  mapFontFamily?: (family: string) => string;
  /**
   * What an image shows, or null for a placeholder. By default an image from
   * project media is a placeholder, since an exported file cannot reach it.
   */
  resolveImage?: (
    src: string,
    image: CanvasImage,
  ) => string | SvgImagePart | null;
  /**
   * The size of an image's file, which is only asked for an image that
   * {@link hasPictureCorners}. Without it, its box gets the round corners.
   */
  imageSize?: (src: string, image: CanvasImage) => ImageSize | undefined;
  /**
   * The area that is drawn, when the document only becomes a picture of it and
   * nobody sees the rest. Shadows are then worked out for that area alone, and
   * a group that reaches far past it is cut to it. Without this, resvg takes
   * seconds for a close look at a large object with a shadow, and can lose what
   * is drawn or crash: see {@link reachesFar}.
   */
  shown?: CanvasRect;
}

/** A part of an image, and where it goes in the image's own coordinates. */
export interface SvgImagePart extends CanvasRect {
  href: string;
}

/** What a document is drawn from. */
export type SvgSource = Pick<CanvasConfig, 'layers' | 'objects'> & {
  background?: string;
};

/** Bounding box result for SVG viewBox computation */
export interface SvgViewBox {
  vX: number;
  vY: number;
  vW: number;
  vH: number;
}

/** Mutable bounding box used during viewBox computation */
interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** The space a pin's marker takes up either side of its position. */
const PIN_REACH = 15;

/** How far a shadow's blur shows: three standard deviations, each half a blur. */
const SHADOW_FADE = 1.5;

/** The filter that cuts a group to the area shown, and changes nothing in it. */
const SHOWN_FILTER = 'canvas-shown';
const CUT_TO_SHOWN = ` filter="url(#${SHOWN_FILTER})"`;

/** Corners as sharp as the canvas draws them. SVG would cut more of them off. */
const SHARP_CORNERS = ` stroke-miterlimit="${MITER_LIMIT}"`;

/**
 * The box around an area once its object has turned, which it does around its
 * own x and y. It touches the corners of a turned rectangle, so anything past
 * the box really is past it; for a path it can be a little generous.
 */
function rotatedBounds(obj: CanvasObject, rect: CanvasRect): CanvasRect {
  const angle = (obj.rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const x of [rect.x - obj.x, rect.x + rect.width - obj.x]) {
    for (const y of [rect.y - obj.y, rect.y + rect.height - obj.y]) {
      xs.push(obj.x + x * cos - y * sin);
      ys.push(obj.y + x * sin + y * cos);
    }
  }
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return {
    x: left,
    y: top,
    width: Math.max(...xs) - left,
    height: Math.max(...ys) - top,
  };
}

/**
 * An object's shadow as it falls on the page, or null when it has none. The
 * canvas scales a shadow with its object but doesn't turn it, and takes an
 * object that is flipped left to right for one that is upside down and turned.
 */
function pageShadow(obj: CanvasObject): Required<CanvasShadow> | null {
  // Pins are annotations with a fixed look.
  if (obj.type === 'pin' || !obj.shadow) return null;
  const { color, blur, offsetX, offsetY, opacity = 1 } = obj.shadow;
  const across = Math.abs(obj.scaleX || 1);
  const down = Math.abs(obj.scaleY || 1);
  const flipped = obj.scaleX * obj.scaleY < 0;
  return {
    color,
    blur: blur * Math.min(across, down),
    offsetX: offsetX * across,
    offsetY: offsetY * (flipped ? -down : down),
    opacity,
  };
}

/** The area an object's ink covers. Null when it draws nothing. */
export function canvasObjectBounds(
  obj: CanvasObject,
  measure: TextMeasurer = estimateTextSize,
): CanvasRect | null {
  if (obj.scaleX === 0 || obj.scaleY === 0) return null;
  const rect = unrotatedBounds(obj, measure);
  return rect && obj.rotation ? rotatedBounds(obj, rect) : rect;
}

/**
 * The area an object changes on the page: its ink and its shadow, which falls
 * in the page's directions however the object has turned.
 */
export function canvasPaintedBounds(
  obj: CanvasObject,
  measure: TextMeasurer = estimateTextSize,
): CanvasRect | null {
  const rect = canvasObjectBounds(obj, measure);
  const shadow = pageShadow(obj);
  if (!rect || !shadow || shadow.opacity === 0) return rect;
  const { blur, offsetX, offsetY } = shadow;
  const fade = blur * SHADOW_FADE;
  const left = Math.min(rect.x, rect.x + offsetX - fade);
  const top = Math.min(rect.y, rect.y + offsetY - fade);
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  return {
    x: left,
    y: top,
    width: Math.max(right, right + offsetX + fade) - left,
    height: Math.max(bottom, bottom + offsetY + fade) - top,
  };
}

/**
 * A box in an object's own coordinates, as it lands on the page. A negative
 * scale flips it back across the position, which a drag past the opposite edge
 * does.
 */
function placedBox(obj: CanvasObject, box: CanvasRect): CanvasRect {
  const scaleX = obj.scaleX || 1;
  const scaleY = obj.scaleY || 1;
  const x1 = obj.x + box.x * scaleX;
  const x2 = obj.x + (box.x + box.width) * scaleX;
  const y1 = obj.y + box.y * scaleY;
  const y2 = obj.y + (box.y + box.height) * scaleY;
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

/** How far a stroke centred on an edge reaches past it, if it shows at all. */
function strokeReach(stroke: string | undefined, strokeWidth = 0): number {
  if (!stroke || stroke === 'none' || stroke === 'transparent') return 0;
  return strokeWidth / 2;
}

/**
 * Points describe the centreline, but the ink sits either side of it — and a
 * pressure stroke can swell past half the nominal width — so the reach has to
 * be added or a wide stroke at the edge of the drawing gets clipped.
 */
function unrotatedBounds(
  obj: CanvasObject,
  measure: TextMeasurer,
): CanvasRect | null {
  switch (obj.type) {
    case 'path':
      return pathBounds(obj);
    case 'shape':
      return shapeBounds(obj);
    case 'text':
      return textBounds(obj, measure);
    case 'pin':
      return pinBounds(obj, measure);
    default:
      return placedBox(obj, { x: 0, y: 0, width: obj.width, height: obj.height });
  }
}

function pathBounds(obj: CanvasPath): CanvasRect | null {
  // Ink that swells is one open line, whatever else the path says.
  const swells = !!obj.pressures?.length;
  const swell = swells ? MAX_RADIUS_RATIO : 1;
  const points = pathHullPoints(obj.points, obj.tension, obj.closed && !swells);
  const box = rectAround(points);
  // Its corners are round, so its ink ends half its width past the points.
  return box && placedBox(obj, grownRect(box, (obj.strokeWidth / 2) * swell));
}

/** The points of a line or arrow, which may only have a width. */
const linePoints = (obj: CanvasShape): number[] =>
  obj.points ?? [0, 0, obj.width, 0];

/** The area of a shape's ink in its own coordinates. */
function shapeInk(obj: CanvasShape, reach: number): CanvasRect | null {
  const { width, height } = obj;
  switch (obj.shapeType) {
    case 'line':
      return lineInk(linePoints(obj), reach);
    case 'arrow': {
      const line = lineInk(linePoints(obj), reach);
      const head = lineInk(arrowHead(linePoints(obj)), reach, true);
      return line && head ? rectUnion(line, head) : line;
    }
    case 'polygon':
      return lineInk(obj.points ?? [], reach, true);
    case 'ellipse':
      // Ellipses draw around their origin; everything else from the top-left.
      return grownRect({ x: -width / 2, y: -height / 2, width, height }, reach);
    default:
      return grownRect({ x: 0, y: 0, width, height }, reach);
  }
}

function shapeBounds(obj: CanvasShape): CanvasRect | null {
  const ink = shapeInk(obj, strokeReach(obj.stroke, obj.strokeWidth));
  return ink && placedBox(obj, ink);
}

function textBounds(obj: CanvasText, measure: TextMeasurer): CanvasRect {
  const { width, height } = layoutCanvasText(obj, measure);
  const reach = strokeReach(obj.stroke, obj.strokeWidth);
  return placedBox(obj, grownRect({ x: 0, y: 0, width, height }, reach));
}

function pinBounds(obj: CanvasPin, measure: TextMeasurer): CanvasRect {
  const marker = grownRect({ x: 0, y: 0, width: 0, height: 0 }, PIN_REACH);
  const label = centredPinLabel(obj, measure);
  const box = label ? rectUnion(marker, textBounds(label, measure)) : marker;
  return placedBox(obj, box);
}

/** The name of a pin, moved left until its middle is under the marker. */
function centredPinLabel(
  obj: CanvasPin,
  measure: TextMeasurer,
): CanvasText | null {
  const label = canvasPinLabel(obj);
  return label && { ...label, x: -layoutCanvasText(label, measure).width / 2 };
}

/** Compute SVG viewBox from visible objects across visible layers */
export function computeSvgViewBox(
  source: SvgSource,
  visibleLayers: CanvasLayer[],
  options: SvgOptions = {},
): SvgViewBox {
  const b: Bounds = {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };

  const visibleLayerIds = new Set(visibleLayers.map((l) => l.id));
  for (const obj of source.objects) {
    if (!obj.visible) continue;
    // Pins are annotations rendered above every layer, regardless of layer
    // visibility — everything else follows its layer.
    if (obj.type !== 'pin' && !visibleLayerIds.has(obj.layerId)) continue;
    const rect = canvasPaintedBounds(obj, options.measureText);
    if (!rect) continue;
    b.minX = Math.min(b.minX, rect.x);
    b.minY = Math.min(b.minY, rect.y);
    b.maxX = Math.max(b.maxX, rect.x + rect.width);
    b.maxY = Math.max(b.maxY, rect.y + rect.height);
  }

  const PAD = 20;
  return {
    vX: (Number.isFinite(b.minX) ? b.minX : 0) - PAD,
    vY: (Number.isFinite(b.minY) ? b.minY : 0) - PAD,
    vW:
      (Number.isFinite(b.maxX) && b.maxX > b.minX ? b.maxX - b.minX : 800) +
      PAD * 2,
    vH:
      (Number.isFinite(b.maxY) && b.maxY > b.minY ? b.maxY - b.minY : 600) +
      PAD * 2,
  };
}

/** Build the SVG transform attribute for an object */
function buildTransformAttr(obj: CanvasObject): string {
  const transforms: string[] = [`translate(${obj.x},${obj.y})`];
  if (obj.rotation) transforms.push(`rotate(${obj.rotation})`);
  if (obj.scaleX !== 1 || obj.scaleY !== 1)
    transforms.push(`scale(${obj.scaleX},${obj.scaleY})`);
  return `transform="${transforms.join(' ')}"`;
}

/**
 * Whether a group has to be cut to the area shown.
 *
 * resvg draws a group with an effect as a picture of its own, and cuts that to
 * twice the size of the drawing past its left and top edge. It cuts any group
 * inside in the same way, but forgets that the first cut has moved everything:
 * what is shown then lies past the second cut. Such a group goes missing, or
 * the render crashes. Half the size is well before that.
 */
function reachesFar(bounds: CanvasRect | null, shown?: CanvasRect): boolean {
  if (!bounds || !shown) return false;
  return (
    bounds.x < shown.x - shown.width / 2 ||
    bounds.y < shown.y - shown.height / 2
  );
}

/** The area of a shadow's filter, which cuts off anything outside it. */
function shadowArea(
  painted: CanvasRect,
  { blur, offsetX, offsetY }: CanvasShadow,
  shown?: CanvasRect,
): CanvasRect {
  // The margin is for text that comes out wider than measured, in an export read
  // without the font.
  const margin = Math.max(painted.width, painted.height) / 2;
  const area = grownRect(painted, margin);
  if (!shown) return area;
  // What casts a shadow into the area shown can lie outside it, though resvg
  // needs a limit to that too.
  const fade = blur * SHADOW_FADE;
  const across = Math.min(Math.abs(offsetX) + fade, shown.width);
  const down = Math.min(Math.abs(offsetY) + fade, shown.height);
  return rectIntersection(area, grownRect(shown, across, down));
}

/**
 * The area of a filter, in page units. That also works for a line, whose height
 * is no use as a base for percentages.
 */
const filterArea = ({ x, y, width, height }: CanvasRect): string =>
  `filterUnits="userSpaceOnUse" x="${x}" y="${y}" width="${width}" height="${height}"`;

/**
 * The steps of a filter that draw a shadow under the picture named `object`.
 * One feDropShadow says the same, but resvg makes the colour of that too light.
 */
function shadowSteps(
  { color, blur, offsetX, offsetY, opacity }: Required<CanvasShadow>,
  object: string,
): string {
  return [
    // A canvas shadow's blur is twice the standard deviation of its Gaussian.
    `<feGaussianBlur in="${object}" stdDeviation="${blur / 2}"/>`,
    `<feOffset dx="${offsetX}" dy="${offsetY}" result="fallen"/>`,
    `<feFlood flood-color="${colorAttr(color)}" flood-opacity="${opacity}"/>`,
    '<feComposite in2="fallen" operator="in" result="shadow"/>',
    `<feMerge><feMergeNode in="shadow"/><feMergeNode in="${object}"/></feMerge>`,
  ].join('');
}

/**
 * The group an object needs for its opacity, shadow and blend mode, which the
 * canvas applies outside its transform. Without attributes it needs none.
 */
function objectEffects(
  obj: CanvasObject,
  { measureText, shown }: SvgOptions,
): { defs: string; attrs: string } {
  const opacity = obj.opacity ?? 1;
  // Pins are annotations with a fixed look. Anything but a blend mode could
  // style the drawing in other ways.
  const blend =
    obj.blendMode &&
    obj.type !== 'pin' &&
    CANVAS_BLEND_MODES.includes(obj.blendMode)
      ? ` style="mix-blend-mode:${obj.blendMode}"`
      : '';
  const shadow = pageShadow(obj);
  if (!shadow && !blend && opacity >= 1) return { defs: '', attrs: '' };

  const painted = canvasPaintedBounds(obj, measureText);
  if (!shadow || !painted) {
    const faded = opacity < 1 ? ` opacity="${opacity}"` : '';
    const cut = reachesFar(painted, shown) ? CUT_TO_SHOWN : '';
    return { defs: '', attrs: faded + cut + blend };
  }

  const id = `shadow-${++svgIdCounter}`;
  const area = filterArea(shadowArea(painted, shadow, shown));
  // Faded before the shadow falls, which then shows through as on the canvas.
  const steps =
    opacity < 1
      ? `<feComponentTransfer result="faded"><feFuncA type="linear" slope="${opacity}"/></feComponentTransfer>${shadowSteps(shadow, 'faded')}`
      : shadowSteps(shadow, 'SourceGraphic');
  return {
    // A canvas mixes colours as they are; a filter would do it in linear light.
    defs: `<defs><filter id="${id}" ${area} color-interpolation-filters="sRGB">${steps}</filter></defs>`,
    attrs: ` filter="url(#${id})"${blend}`,
  };
}

/** What the group of a layer needs beside its opacity. */
function layerEffects(
  layer: CanvasLayer,
  objects: CanvasObject[],
  { measureText, shown }: SvgOptions,
): string {
  // Each layer is its own canvas in the app, so a blend mode only mixes with
  // what is on its own layer.
  const isolated = objects.some((obj) => obj.blendMode)
    ? ' style="isolation:isolate"'
    : '';
  if (!isolated && layer.opacity >= 1) return '';
  const far = objects.some((obj) =>
    reachesFar(canvasPaintedBounds(obj, measureText), shown),
  );
  return (far ? CUT_TO_SHOWN : '') + isolated;
}

/** Convert a CanvasObject to an SVG element string */
export function canvasObjectToSvgElement(
  obj: CanvasObject,
  options: SvgOptions = {},
): string {
  const tf = buildTransformAttr(obj);
  const element = canvasObjectToSvgShape(obj, tf, options);
  if (!element) return element;

  const { defs, attrs } = objectEffects(obj, options);
  return attrs ? `${defs}<g${attrs}>${element}</g>` : element;
}

function canvasObjectToSvgShape(
  obj: CanvasObject,
  tf: string,
  options: SvgOptions,
): string {
  switch (obj.type) {
    case 'shape':
      return canvasShapeToSvg(obj, tf);
    case 'text':
      return canvasTextToSvg(obj, tf, options);
    case 'path':
      return canvasPathToSvg(obj, tf);
    case 'image':
      return canvasImageToSvg(obj, tf, options);
    case 'pin':
      return canvasPinToSvg(obj, tf, options);
    default:
      return '';
  }
}

/**
 * SVG `<defs>` + fill reference for a CSS gradient fill, or null for plain
 * colors. Laid out in the shape's own units as on the canvas: fractions of its
 * box would stretch the gradient's direction along with the box.
 */
function svgGradientFill(
  obj: CanvasShape,
  fill: string,
): { defs: string; fillRef: string } | null {
  const gradient = parseCssGradient(fill);
  if (!gradient) return null;

  const { width, height, center } = canvasGradientBox(obj);

  const id = `grad-${++svgIdCounter}`;
  const stops = gradient.stops
    .map(
      (stop) =>
        `<stop offset="${Math.round(stop.offset * 1000) / 10}%" stop-color="${svgEsc(stop.color)}"/>`,
    )
    .join('');

  if (gradient.type === 'linear') {
    const { start, end } = linearGradientLine(
      gradient.angle,
      width,
      height,
      center,
    );
    const defs = `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${start.x}" y1="${start.y}" x2="${end.x}" y2="${end.y}">${stops}</linearGradient></defs>`;
    return { defs, fillRef: `url(#${id})` };
  }

  const radius = Math.hypot(width, height) / 2;
  const defs = `<defs><radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${center.x}" cy="${center.y}" r="${radius}">${stops}</radialGradient></defs>`;
  return { defs, fillRef: `url(#${id})` };
}

/** A colour as the value of an attribute. */
function colorAttr(color: string): string {
  return svgEsc(plainColor(color));
}

/** The attribute for round corners, no rounder than half the shorter side. */
function cornersAttr(
  radius: number | undefined,
  { width, height }: ImageSize,
): string {
  return radius ? ` rx="${Math.min(radius, width / 2, height / 2)}"` : '';
}

/** A flat coordinate array as the value of an SVG `points` attribute. */
function pointsAttr(points: number[]): string {
  const pairs: string[] = [];
  for (let i = 0; i < points.length; i += 2) {
    pairs.push(`${points[i]},${points[i + 1]}`);
  }
  return pairs.join(' ');
}

/**
 * Convert a line or arrow. The outline of an arrow's head is as wide as its
 * line, as on the canvas, so the head of a thick arrow is larger.
 */
function canvasLineToSvg(obj: CanvasShape, tf: string, dash: string): string {
  const points = linePoints(obj);
  const stroke = `stroke="${colorAttr(obj.stroke)}" stroke-width="${obj.strokeWidth}"${SHARP_CORNERS}`;
  const line = `<polyline ${tf} points="${pointsAttr(points)}" fill="none" ${stroke}${dash}/>`;
  const head = obj.shapeType === 'arrow' ? pointsAttr(arrowHead(points)) : '';
  if (!head) return line;
  return `${line}<polygon ${tf} points="${head}" fill="${colorAttr(obj.stroke)}" ${stroke}/>`;
}

/** Convert a CanvasShape to its SVG element string */
export function canvasShapeToSvg(obj: CanvasShape, tf: string): string {
  const gradient = isGradientFill(obj.fill)
    ? svgGradientFill(obj, obj.fill)
    : null;
  const fill = gradient?.fillRef ?? colorAttr(obj.fill ?? 'none');
  const gradientDefs = gradient?.defs ?? '';
  const base = `fill="${fill}" stroke="${colorAttr(obj.stroke)}" stroke-width="${obj.strokeWidth}"${SHARP_CORNERS}`;
  const dash = obj.dash?.length
    ? ` stroke-dasharray="${obj.dash.join(',')}"`
    : '';

  switch (obj.shapeType) {
    case 'rect':
      return `${gradientDefs}<rect ${tf} width="${obj.width}" height="${obj.height}" ${base}${dash}${cornersAttr(obj.cornerRadius, obj)}/>`;
    case 'ellipse': {
      // Ellipses draw around their origin, as on the canvas.
      const rx = obj.width / 2;
      const ry = obj.height / 2;
      return `${gradientDefs}<ellipse ${tf} rx="${rx}" ry="${ry}" ${base}${dash}/>`;
    }
    case 'line':
    case 'arrow':
      return canvasLineToSvg(obj, tf, dash);
    case 'polygon':
      return `${gradientDefs}<polygon ${tf} points="${pointsAttr(obj.points ?? [])}" ${base}${dash}/>`;
    default:
      return '';
  }
}

/** Where a line of text is anchored in its box, and how. */
function textAnchor(
  align: CanvasText['align'],
  boxWidth: number,
): { anchor: string; x: number } {
  if (align === 'center') return { anchor: 'middle', x: boxWidth / 2 };
  if (align === 'right') return { anchor: 'end', x: boxWidth };
  return { anchor: 'start', x: 0 };
}

/** Convert a CanvasText to an SVG text element, one tspan per line. */
export function canvasTextToSvg(
  obj: CanvasText,
  tf: string,
  options: SvgOptions = {},
): string {
  const layout = layoutCanvasText(obj, options.measureText ?? estimateTextSize);
  const { anchor, x } = textAnchor(obj.align, layout.width);
  const family = options.mapFontFamily?.(obj.fontFamily) ?? obj.fontFamily;
  const bold = obj.fontStyle.includes('bold') ? 'bold' : 'normal';
  const italic = obj.fontStyle.includes('italic') ? 'italic' : 'normal';

  const attrs = [
    tf,
    `fill="${colorAttr(obj.fill)}"`,
    `font-family="${svgEsc(cssFontFamily(family))}"`,
    `font-size="${obj.fontSize}"`,
    `font-weight="${bold}"`,
    `font-style="${italic}"`,
    `text-anchor="${anchor}"`,
    'xml:space="preserve"',
  ];
  if (obj.letterSpacing) {
    attrs.push(
      `letter-spacing="${obj.letterSpacing}"`,
      // The canvas places such letters one by one.
      'style="font-kerning:none"',
    );
  }
  if (obj.stroke && obj.strokeWidth) {
    attrs.push(
      `stroke="${colorAttr(obj.stroke)}"`,
      `stroke-width="${obj.strokeWidth}"`,
      // The canvas cuts the corners of letters sooner, or they grow spikes.
      'stroke-miterlimit="2"',
      'paint-order="stroke"',
    );
  }

  const lines = layout.lines
    .map((line, index) => {
      const y = layout.firstBaseline + index * layout.lineHeightPx;
      return `<tspan x="${x}" y="${y}">${svgEsc(line.text)}</tspan>`;
    })
    .join('');
  return `<text ${attrs.join(' ')}>${lines}</text>`;
}

/** Convert a CanvasPath to an SVG polyline element */
export function canvasPathToSvg(obj: CanvasPath, tf: string): string {
  if (obj.points.length < 4) return '';

  // Pressure ink is a filled outline, matching how it renders on the canvas.
  if (obj.pressures?.length) {
    const outline = buildInkOutline(
      obj.points,
      obj.pressures,
      obj.strokeWidth,
      obj.tension,
    );
    const d = buildPathData(roundCoords(outline), 0, true);
    if (!d) return '';
    return `<path ${tf} d="${d}" fill="${colorAttr(obj.stroke)}" stroke="none"/>`;
  }

  const d = buildPathData(obj.points, obj.tension, obj.closed);
  if (!d) return '';
  const fill = obj.closed && obj.fill ? colorAttr(obj.fill) : 'none';
  return `<path ${tf} d="${d}" fill="${fill}" stroke="${colorAttr(obj.stroke)}" stroke-width="${obj.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

const IMAGE_FIT: Record<NonNullable<CanvasImage['fit']>, string> = {
  fill: 'none',
  cover: 'xMidYMid slice',
  contain: 'xMidYMid meet',
};

/** Convert a CanvasImage to an SVG image or placeholder rect */
export function canvasImageToSvg(
  obj: CanvasImage,
  tf: string,
  options: SvgOptions = {},
): string {
  const resolved = options.resolveImage
    ? options.resolveImage(obj.src, obj)
    : defaultImageSource(obj.src);
  if (!resolved) {
    return `<rect ${tf} width="${obj.width}" height="${obj.height}" fill="#ccc" stroke="#999" stroke-width="1"${cornersAttr(obj.cornerRadius, obj)}/>`;
  }

  const size = `width="${obj.width}" height="${obj.height}"`;
  // A part is cut to where it goes, so it is not fitted again.
  const content =
    typeof resolved === 'string'
      ? `href="${svgEsc(resolved)}" ${size} preserveAspectRatio="${IMAGE_FIT[obj.fit ?? 'fill']}"`
      : `href="${svgEsc(resolved.href)}" x="${resolved.x}" y="${resolved.y}" width="${resolved.width}" height="${resolved.height}" preserveAspectRatio="none"`;
  const image = (extra: string): string => `<image ${tf} ${content}${extra}/>`;
  const spills = typeof resolved !== 'string' && isPastBox(resolved, obj);
  if (!obj.cornerRadius && !spills) return image('');

  const clip = `image-clip-${++svgIdCounter}`;
  const clipped = image(` clip-path="url(#${clip})"`);
  return `<defs><clipPath id="${clip}">${imageOutline(obj, options)}</clipPath></defs>${clipped}`;
}

/** What an image is cut to: its box, or the picture that is fitted into it. */
function imageOutline(obj: CanvasImage, options: SvgOptions): string {
  const file = hasPictureCorners(obj)
    ? options.imageSize?.(obj.src, obj)
    : undefined;
  const { x, y, width, height } = file
    ? canvasImageRect(obj, file)
    : { x: 0, y: 0, width: obj.width, height: obj.height };
  const place = x || y ? `x="${x}" y="${y}" ` : '';
  return `<rect ${place}width="${width}" height="${height}"${cornersAttr(obj.cornerRadius, { width, height })}/>`;
}

/** Whether a part, which ends on whole pixels, reaches past the image's box. */
function isPastBox(part: CanvasRect, box: { width: number; height: number }): boolean {
  const slack = 1e-6;
  return (
    part.x < -slack ||
    part.y < -slack ||
    part.x + part.width > box.width + slack ||
    part.y + part.height > box.height + slack
  );
}

function defaultImageSource(src: string): string | null {
  return src.startsWith('media:') ? null : src;
}

/** Convert a CanvasPin to an SVG circle marker with its name under it */
export function canvasPinToSvg(
  obj: CanvasPin,
  tf: string,
  options: SvgOptions = {},
): string {
  const marker = `<circle r="12" fill="${colorAttr(obj.color)}" stroke="#fff" stroke-width="2"/>`;
  const label = centredPinLabel(obj, options.measureText ?? estimateTextSize);
  const name = label
    ? canvasTextToSvg(label, buildTransformAttr(label), options)
    : '';
  return `<g ${tf}>${marker}${name}</g>`;
}

/** A rectangular export region in canvas world coordinates. */
export type SvgExportRegion = CanvasRect;

/**
 * Build a complete SVG document string from a canvas config.
 * Returns the SVG markup as a string.
 *
 * With a `region` (canvas size or crop frame) the viewBox is exactly that
 * rect — the SVG viewBox crops overhanging content naturally. Otherwise the
 * viewBox is fitted around the visible content as before.
 */
export function buildSvgDocument(
  source: SvgSource,
  region?: SvgExportRegion,
  options: SvgOptions = {},
): string {
  const visibleLayers = [...source.layers]
    .sort((a, b) => a.order - b.order)
    .filter((l) => l.visible);

  const { vX, vY, vW, vH } = region
    ? { vX: region.x, vY: region.y, vW: region.width, vH: region.height }
    : computeSvgViewBox(source, visibleLayers, options);

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"`,
    `  width="${vW}" height="${vH}" viewBox="${vX} ${vY} ${vW} ${vH}">`,
  ];

  // The page colour is part of the drawing: without it, light ink on a dark
  // page becomes light ink on whatever the viewer's background happens to be.
  if (source.background) {
    lines.push(
      `  <rect id="page" x="${vX}" y="${vY}" width="${vW}" height="${vH}" fill="${colorAttr(source.background)}"/>`,
    );
  }

  if (options.shown) {
    lines.push(
      `  <defs><filter id="${SHOWN_FILTER}" ${filterArea(options.shown)} color-interpolation-filters="sRGB"><feOffset dx="0" dy="0"/></filter></defs>`,
    );
  }

  for (const layer of visibleLayers) {
    const layerObjs = source.objects.filter(
      (o) => o.layerId === layer.id && o.visible && o.type !== 'pin',
    );
    // Match the renderer: backgrounds always draw below the layer's objects.
    const objs = [
      ...layerObjs.filter((o) => isBackgroundImage(o)),
      ...layerObjs.filter((o) => !isBackgroundImage(o)),
    ];
    if (!objs.length) continue;
    lines.push(
      `  <g id="${svgEsc(layer.id)}" opacity="${layer.opacity}"${layerEffects(layer, objs, options)}>`,
    );
    for (const obj of objs) {
      lines.push('    ' + canvasObjectToSvgElement(obj, options));
    }
    lines.push('  </g>');
  }

  // Pins render above every layer, independent of layer visibility.
  const pins = source.objects.filter((o) => o.type === 'pin' && o.visible);
  if (pins.length > 0) {
    lines.push('  <g id="annotations">');
    for (const pin of pins) {
      lines.push('    ' + canvasObjectToSvgElement(pin, options));
    }
    lines.push('  </g>');
  }

  lines.push('</svg>');
  return lines.join('\n');
}
