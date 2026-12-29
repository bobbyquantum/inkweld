import { describe, expect, it } from 'vitest';

import { linearGradientLine } from '../src/gradient';
import { buildInkOutline, buildPathData, roundCoords } from '../src/ink-stroke';
import {
  type CanvasConfig,
  type CanvasImage,
  type CanvasLayer,
  type CanvasObject,
  type CanvasPath,
  type CanvasPin,
  type CanvasShape,
  type CanvasText,
  LIGHT_PAGE,
} from '../src/model';
import {
  buildSvgDocument,
  canvasImageToSvg,
  canvasObjectBounds,
  canvasObjectToSvgElement,
  canvasPaintedBounds,
  canvasPathToSvg,
  canvasPinToSvg,
  canvasShapeToSvg,
  canvasTextToSvg,
  computeSvgViewBox,
} from '../src/svg';
import type { TextMeasurer } from '../src/text-layout';

// ─────────────────────────────────────────────────────────────────────────
// Shared test fixtures
// ─────────────────────────────────────────────────────────────────────────

const baseObj = {
  id: 'x',
  layerId: 'l',
  x: 0,
  y: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  visible: true,
  locked: false,
};

const defaultLayer: CanvasLayer = {
  id: 'layer-1',
  name: 'Layer 1',
  visible: true,
  locked: false,
  opacity: 1,
  order: 0,
};

function makeConfig(
  objects: CanvasObject[],
  layers: CanvasLayer[] = [defaultLayer],
): CanvasConfig {
  return { elementId: 'test', layers, objects, ...LIGHT_PAGE };
}

// ─────────────────────────────────────────────────────────────────────────
// page background
// ─────────────────────────────────────────────────────────────────────────

describe('buildSvgDocument page background', () => {
  it('paints the page colour across the viewBox when set', () => {
    const text: CanvasText = {
      ...baseObj,
      layerId: 'layer-1',
      type: 'text',
      text: 'Title',
      fontSize: 16,
      fontFamily: 'Arial',
      fontStyle: 'normal',
      fill: '#000',
      width: 200,
      align: 'left',
    };
    const svg = buildSvgDocument(
      { ...makeConfig([text]), background: '#1e1e1e' },
      { x: 5, y: 10, width: 200, height: 100 },
    );
    expect(svg).toContain(
      '<rect id="page" x="5" y="10" width="200" height="100" fill="#1e1e1e"/>',
    );
    // The page sits under everything else.
    expect(svg.indexOf('id="page"')).toBeLessThan(svg.indexOf('Title'));
  });

  it('omits the page rect for a canvas without a background', () => {
    const { background: _omitted, ...bare } = makeConfig([]);
    const svg = buildSvgDocument(bare as CanvasConfig);
    expect(svg).not.toContain('id="page"');
  });
});

// ─────────────────────────────────────────────────────────────────────────
// computeSvgViewBox
// ─────────────────────────────────────────────────────────────────────────

describe('computeSvgViewBox', () => {
  it('should return default viewBox when no visible objects exist', () => {
    const config = makeConfig([]);
    const result = computeSvgViewBox(config, [defaultLayer]);
    expect(result).toEqual({ vX: -20, vY: -20, vW: 840, vH: 640 });
  });

  it('should compute viewBox from a single rect shape', () => {
    const obj: CanvasShape = {
      ...baseObj,
      layerId: 'layer-1',
      type: 'shape',
      shapeType: 'rect',
      x: 50,
      y: 100,
      width: 200,
      height: 150,
      stroke: '#000',
      strokeWidth: 0,
    };
    const config = makeConfig([obj]);
    const result = computeSvgViewBox(config, [defaultLayer]);
    // min: (50, 100), max: (250, 250) → pad 20
    expect(result).toEqual({ vX: 30, vY: 80, vW: 240, vH: 190 });
  });

  it('should compute viewBox from path objects using points', () => {
    const obj: CanvasPath = {
      ...baseObj,
      layerId: 'layer-1',
      type: 'path',
      x: 10,
      y: 20,
      points: [0, 0, 100, 50, 200, 100],
      stroke: '#000',
      strokeWidth: 2,
      closed: false,
      tension: 0,
    };
    const config = makeConfig([obj]);
    const result = computeSvgViewBox(config, [defaultLayer]);
    // Centreline min (10, 20) / max (210, 120), widened by half of the 2px
    // stroke on every side so the ink itself is inside the viewBox.
    expect(result).toEqual({ vX: -11, vY: -1, vW: 242, vH: 142 });
  });

  it('should compute viewBox from arrow shape using points', () => {
    const obj: CanvasShape = {
      ...baseObj,
      layerId: 'layer-1',
      type: 'shape',
      shapeType: 'arrow',
      x: 0,
      y: 0,
      width: 100,
      height: 0,
      points: [0, 0, 100, 50],
      stroke: '#000',
      strokeWidth: 1,
    };
    const config = makeConfig([obj]);
    const result = computeSvgViewBox(config, [defaultLayer]);
    // Half the line's width, then 20 of padding.
    expect(result.vX).toBe(-20.5);
    expect(result.vY).toBe(-20.5);
    // The tip of its head ends 1.1 past the last point.
    expect(result.vW).toBeCloseTo(141.5);
  });

  it('should factor in scaleX/scaleY for shapes', () => {
    const obj: CanvasShape = {
      ...baseObj,
      layerId: 'layer-1',
      type: 'shape',
      shapeType: 'rect',
      x: 0,
      y: 0,
      scaleX: 2,
      scaleY: 3,
      width: 50,
      height: 50,
      stroke: '#000',
      strokeWidth: 0,
    };
    const config = makeConfig([obj]);
    const result = computeSvgViewBox(config, [defaultLayer]);
    // width = 50 * 2 = 100, height = 50 * 3 = 150
    expect(result.vW).toBe(140); // 100 + 40
    expect(result.vH).toBe(190); // 150 + 40
  });

  it('should skip hidden objects', () => {
    const hidden: CanvasShape = {
      ...baseObj,
      layerId: 'layer-1',
      type: 'shape',
      shapeType: 'rect',
      x: 1000,
      y: 1000,
      visible: false,
      width: 50,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
    };
    const config = makeConfig([hidden]);
    const result = computeSvgViewBox(config, [defaultLayer]);
    // Hidden object shouldn't affect bounds → default
    expect(result).toEqual({ vX: -20, vY: -20, vW: 840, vH: 640 });
  });

  it('should only include objects from visible layers', () => {
    const obj: CanvasShape = {
      ...baseObj,
      layerId: 'hidden-layer',
      type: 'shape',
      shapeType: 'rect',
      x: 50,
      y: 50,
      width: 100,
      height: 100,
      stroke: '#000',
      strokeWidth: 1,
    };
    const hiddenLayer: CanvasLayer = {
      ...defaultLayer,
      id: 'hidden-layer',
      visible: false,
    };
    const config = makeConfig([obj], [hiddenLayer]);
    // Pass empty visible layers array
    const result = computeSvgViewBox(config, []);
    expect(result).toEqual({ vX: -20, vY: -20, vW: 840, vH: 640 });
  });

  it('should centre the room for a pin on its position', () => {
    const obj: CanvasPin = {
      ...baseObj,
      layerId: 'layer-1',
      type: 'pin',
      x: 100,
      y: 200,
      label: 'Pin',
      icon: 'place',
      color: '#f00',
    };
    const config = makeConfig([obj]);
    const result = computeSvgViewBox(config, [defaultLayer]);
    // 15 to each side of (100, 200) for the marker, and a margin of 20
    expect(result.vX).toBe(65);
    expect(result.vY).toBe(165);
  });

  it('should leave room for the name of a pin at the edge', () => {
    const pin: CanvasPin = {
      ...baseObj,
      layerId: 'layer-1',
      type: 'pin',
      x: 100,
      y: 200,
      label: 'Old Harbour Gate',
      icon: 'place',
      color: '#f00',
    };
    const area = computeSvgViewBox(makeConfig([pin]), [defaultLayer], {
      measureText: () => ({ width: 90, ascent: 10, descent: 2 }),
    });
    expect(area.vX).toBe(100 - 45 - 1.5 - 20);
    expect(area.vX + area.vW).toBe(100 + 45 + 1.5 + 20);
    // The name is one line of 12 that starts 14 under the pin's place
    expect(area.vY + area.vH).toBe(200 + 14 + 12 + 1.5 + 20);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// canvasShapeToSvg
// ─────────────────────────────────────────────────────────────────────────

describe('canvasShapeToSvg', () => {
  const tf = 'transform="translate(10,20)"';

  it('should render a rect shape', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'rect',
      width: 100,
      height: 50,
      fill: '#ff0000',
      stroke: '#000',
      strokeWidth: 2,
    };
    const svg = canvasShapeToSvg(obj, tf);
    expect(svg).toContain('<rect');
    expect(svg).toContain('width="100"');
    expect(svg).toContain('height="50"');
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('stroke="#000"');
  });

  it('should render a rect with corner radius', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'rect',
      width: 100,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
      cornerRadius: 8,
    };
    const svg = canvasShapeToSvg(obj, tf);
    expect(svg).toContain('rx="8"');
  });

  it('should render an ellipse', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'ellipse',
      width: 100,
      height: 60,
      fill: '#0f0',
      stroke: '#000',
      strokeWidth: 1,
    };
    const svg = canvasShapeToSvg(obj, tf);
    expect(svg).toContain('<ellipse');
    expect(svg).toContain('rx="50"');
    expect(svg).toContain('ry="30"');
    // Its position is its centre, as on the canvas.
    expect(svg).not.toContain('cx=');
    expect(svg).not.toContain('cy=');
  });

  it('should render a line', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'line',
      width: 100,
      height: 0,
      points: [0, 0, 100, 50],
      stroke: '#000',
      strokeWidth: 2,
    };
    const svg = canvasShapeToSvg(obj, tf);
    expect(svg).toContain('<polyline');
    expect(svg).toContain('points="0,0 100,50"');
    expect(svg).toContain('fill="none"');
  });

  it('should render an arrow as its line and its head', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'arrow',
      width: 100,
      height: 0,
      points: [0, 0, 100, 0],
      stroke: '#333',
      strokeWidth: 2,
    };
    const svg = canvasShapeToSvg(obj, tf);
    expect(svg).toMatch(/<polyline [^>]*points="0,0 100,0" fill="none"/);
    expect(svg).toMatch(
      /<polygon [^>]*points="100,0 90,5 90,-5" fill="#333" stroke="#333" stroke-width="2"/,
    );
  });

  it('should render a polygon', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'polygon',
      width: 100,
      height: 100,
      points: [0, 0, 50, 100, 100, 0],
      fill: '#f00',
      stroke: '#000',
      strokeWidth: 1,
    };
    const svg = canvasShapeToSvg(obj, tf);
    expect(svg).toContain('<polygon');
    expect(svg).toContain('points="0,0 50,100 100,0"');
  });

  it('should include stroke-dasharray for dashed shapes', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'rect',
      width: 100,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
      dash: [5, 3],
    };
    const svg = canvasShapeToSvg(obj, tf);
    expect(svg).toContain('stroke-dasharray="5,3"');
  });

  it('should use "none" when fill is undefined', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'rect',
      width: 100,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
    };
    const svg = canvasShapeToSvg(obj, tf);
    expect(svg).toContain('fill="none"');
  });

  it('should return empty string for unknown shape type', () => {
    const obj = {
      ...baseObj,
      type: 'shape' as const,
      shapeType: 'unknown' as never,
      width: 100,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
    };
    expect(canvasShapeToSvg(obj, tf)).toBe('');
  });

  it('should fall back to default points for line without points', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'line',
      width: 80,
      height: 0,
      stroke: '#000',
      strokeWidth: 1,
    };
    const svg = canvasShapeToSvg(obj, tf);
    expect(svg).toContain('points="0,0 80,0"');
  });
});

// ─────────────────────────────────────────────────────────────────────────
// canvasTextToSvg
// ─────────────────────────────────────────────────────────────────────────

describe('canvasTextToSvg', () => {
  const tf = 'transform="translate(0,0)"';

  it('should render text with correct style attributes', () => {
    const obj: CanvasText = {
      ...baseObj,
      type: 'text',
      text: 'Hello',
      fontSize: 16,
      fontFamily: 'Arial',
      fontStyle: 'normal',
      fill: '#000',
      width: 200,
      align: 'left',
    };
    const svg = canvasTextToSvg(obj, tf);
    expect(svg).toContain('<text');
    expect(svg).toContain('fill="#000"');
    expect(svg).toContain('font-size="16"');
    expect(svg).toContain('font-family="&#39;Arial&#39;"');
    expect(svg).toContain('text-anchor="start"');
    expect(svg).toContain('x="0"');
    expect(svg).toContain('>Hello</tspan></text>');
  });

  it('should map center alignment to middle anchor', () => {
    const obj: CanvasText = {
      ...baseObj,
      type: 'text',
      text: 'Centered',
      fontSize: 16,
      fontFamily: 'Arial',
      fontStyle: 'normal',
      fill: '#000',
      width: 200,
      align: 'center',
    };
    const svg = canvasTextToSvg(obj, tf);
    expect(svg).toContain('text-anchor="middle"');
    expect(svg).toContain('x="100"');
  });

  it('should map right alignment to end anchor', () => {
    const obj: CanvasText = {
      ...baseObj,
      type: 'text',
      text: 'Right',
      fontSize: 16,
      fontFamily: 'Arial',
      fontStyle: 'normal',
      fill: '#000',
      width: 200,
      align: 'right',
    };
    const svg = canvasTextToSvg(obj, tf);
    expect(svg).toContain('text-anchor="end"');
    expect(svg).toContain('x="200"');
  });

  it.each([
    ['bold', ['font-weight="bold"']],
    ['italic', ['font-style="italic"']],
    ['bold italic', ['font-weight="bold"', 'font-style="italic"']],
  ] as const)('should apply %s style', (fontStyle, expected) => {
    const obj: CanvasText = {
      ...baseObj,
      type: 'text',
      text: 'Styled',
      fontSize: 16,
      fontFamily: 'Arial',
      fontStyle,
      fill: '#000',
      width: 200,
      align: 'left',
    };
    const svg = canvasTextToSvg(obj, tf);
    for (const attr of expected) expect(svg).toContain(attr);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// canvasPathToSvg
// ─────────────────────────────────────────────────────────────────────────

describe('computeSvgViewBox with turned objects', () => {
  it('fits an object where turning it takes it', () => {
    const turned = {
      id: 'r',
      layerId: defaultLayer.id,
      type: 'shape',
      shapeType: 'rect',
      x: 100,
      y: 100,
      rotation: 90,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
      width: 100,
      height: 50,
      stroke: '#000',
      strokeWidth: 0,
    } satisfies CanvasObject;

    const result = computeSvgViewBox(makeConfig([turned]), [defaultLayer]);

    // Around its corner: x 50 to 100, y 100 to 200, with 20 of padding.
    expect(result.vX).toBeCloseTo(30);
    expect(result.vY).toBeCloseTo(80);
    expect(result.vW).toBeCloseTo(90);
    expect(result.vH).toBeCloseTo(140);
  });
});

describe('computeSvgViewBox path bounds', () => {
  function pathAt(overrides: Partial<CanvasPath>): CanvasPath {
    return {
      ...baseObj,
      type: 'path',
      points: [0, 0, 100, 0],
      stroke: '#000',
      strokeWidth: 2,
      closed: false,
      tension: 0,
      ...overrides,
    };
  }

  const layer: CanvasLayer = {
    id: 'l',
    name: 'L',
    visible: true,
    locked: false,
    opacity: 1,
    order: 0,
  };

  it('allows for the swell of a pressure stroke', () => {
    const plain: CanvasConfig = {
      ...LIGHT_PAGE,
      elementId: 'e',
      layers: [layer],
      objects: [pathAt({ layerId: 'l', strokeWidth: 40 })],
    };
    const ink: CanvasConfig = {
      ...LIGHT_PAGE,
      elementId: 'e',
      layers: [layer],
      objects: [pathAt({ layerId: 'l', strokeWidth: 40, pressures: [1, 1] })],
    };

    expect(computeSvgViewBox(ink, [layer]).vH).toBeGreaterThan(
      computeSvgViewBox(plain, [layer]).vH,
    );
  });
});

describe('canvasPathToSvg', () => {
  const tf = 'transform="translate(0,0)"';

  it('should render an open path', () => {
    const obj: CanvasPath = {
      ...baseObj,
      type: 'path',
      points: [0, 0, 50, 50, 100, 0],
      stroke: '#f00',
      strokeWidth: 3,
      closed: false,
      tension: 0,
    };
    const svg = canvasPathToSvg(obj, tf);
    expect(svg).toContain('<path');
    expect(svg).toContain('d="M 0,0 L 50,50 L 100,0"');
    expect(svg).toContain('fill="none"');
    expect(svg).toContain('stroke="#f00"');
  });

  it('should close the path when closed flag is set', () => {
    const obj: CanvasPath = {
      ...baseObj,
      type: 'path',
      points: [0, 0, 50, 50, 100, 0],
      stroke: '#000',
      strokeWidth: 1,
      closed: true,
      fill: '#ff0',
      tension: 0,
    };
    const svg = canvasPathToSvg(obj, tf);
    expect(svg).toContain('Z');
    expect(svg).toContain('fill="#ff0"');
  });

  it('should smooth the path when tension is set', () => {
    const obj: CanvasPath = {
      ...baseObj,
      type: 'path',
      points: [0, 0, 50, 50, 100, 0],
      stroke: '#f00',
      strokeWidth: 3,
      closed: false,
      tension: 0.5,
    };
    const svg = canvasPathToSvg(obj, tf);
    expect(svg).toContain('d="M 0,0 Q ');
    expect(svg).not.toContain('NaN');
    expect(svg).toContain('stroke-linecap="round"');
  });

  it('should render pressure ink as a filled outline', () => {
    const obj: CanvasPath = {
      ...baseObj,
      type: 'path',
      points: [0, 0, 50, 0, 100, 0],
      pressures: [1, 0.5, 0.2],
      stroke: '#123456',
      strokeWidth: 10,
      closed: false,
      tension: 0,
    };
    const svg = canvasPathToSvg(obj, tf);
    expect(svg).toContain('fill="#123456"');
    expect(svg).toContain('stroke="none"');
    expect(svg).toContain('Z');
  });

  it('should smooth pressure ink like any other path', () => {
    const points = [0, 0, 50, 50, 100, 0];
    const pressures = [1, 0.5, 0.2];
    const obj: CanvasPath = {
      ...baseObj,
      type: 'path',
      points,
      pressures,
      stroke: '#123456',
      strokeWidth: 10,
      closed: false,
      tension: 0.35,
    };
    const [, drawn] = /d="([^"]+)"/.exec(canvasPathToSvg(obj, tf)) ?? [];
    const outline = buildInkOutline(points, pressures, 10, 0.35);
    expect(drawn).toBe(buildPathData(roundCoords(outline), 0, true));
    // Long numbers would make the file many times as large
    expect(drawn).not.toMatch(/\.\d{3}/);
    expect(outline).not.toEqual(buildInkOutline(points, pressures, 10));
  });

  it('should return empty string for paths with fewer than 4 points', () => {
    const obj: CanvasPath = {
      ...baseObj,
      type: 'path',
      points: [0, 0],
      stroke: '#000',
      strokeWidth: 1,
      closed: false,
      tension: 0,
    };
    expect(canvasPathToSvg(obj, tf)).toBe('');
  });
});

// ─────────────────────────────────────────────────────────────────────────
// canvasImageToSvg
// ─────────────────────────────────────────────────────────────────────────

describe('canvasImageToSvg', () => {
  const tf = 'transform="translate(0,0)"';

  it('should render an image with href', () => {
    const obj: CanvasImage = {
      ...baseObj,
      type: 'image',
      src: 'https://example.com/img.png',
      width: 200,
      height: 100,
    };
    const svg = canvasImageToSvg(obj, tf);
    expect(svg).toContain('<image');
    expect(svg).toContain('href="https://example.com/img.png"');
    expect(svg).toContain('width="200"');
    expect(svg).toContain('height="100"');
  });

  it('should render placeholder rect for media: URLs', () => {
    const obj: CanvasImage = {
      ...baseObj,
      type: 'image',
      src: 'media:some-image-id',
      width: 150,
      height: 75,
    };
    const svg = canvasImageToSvg(obj, tf);
    expect(svg).toContain('<rect');
    expect(svg).toContain('fill="#ccc"');
    expect(svg).not.toContain('<image');
  });
});

// ─────────────────────────────────────────────────────────────────────────
// canvasPinToSvg
// ─────────────────────────────────────────────────────────────────────────

describe('canvasPinToSvg', () => {
  const tf = 'transform="translate(0,0)"';

  it('should render a pin with circle and label', () => {
    const obj: CanvasPin = {
      ...baseObj,
      type: 'pin',
      label: 'Town',
      icon: 'place',
      color: '#E53935',
    };
    const svg = canvasPinToSvg(obj, tf);
    expect(svg).toContain('<g');
    expect(svg).toContain('<circle r="12"');
    expect(svg).toContain('fill="#E53935"');
    expect(svg).toContain('>Town</tspan></text>');
  });

  it('should centre the label under the marker, whatever the font', () => {
    const obj: CanvasPin = {
      ...baseObj,
      type: 'pin',
      label: 'Town',
      icon: 'place',
      color: '#E53935',
    };
    const svg = canvasPinToSvg(obj, tf, {
      measureText: () => ({ width: 30, ascent: 10, descent: 2 }),
    });
    expect(svg).toContain('<text transform="translate(-15,14)"');
    expect(svg).toContain('text-anchor="middle"');
    expect(svg).toContain('<tspan x="15" y="10">Town</tspan>');
  });

  it('should omit label text when label is empty', () => {
    const obj: CanvasPin = {
      ...baseObj,
      type: 'pin',
      label: '',
      icon: 'place',
      color: '#f00',
    };
    const svg = canvasPinToSvg(obj, tf);
    expect(svg).not.toContain('<text');
  });

  it('should escape special characters in label', () => {
    const obj: CanvasPin = {
      ...baseObj,
      type: 'pin',
      label: 'A & B',
      icon: 'place',
      color: '#f00',
    };
    const svg = canvasPinToSvg(obj, tf);
    expect(svg).toContain('A &amp; B');
  });
});

// ─────────────────────────────────────────────────────────────────────────
// canvasObjectToSvgElement
// ─────────────────────────────────────────────────────────────────────────

describe('canvasObjectToSvgElement', () => {
  it('should wrap translucent objects in an opacity group', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'rect',
      opacity: 0.4,
      width: 100,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
    };
    const svg = canvasObjectToSvgElement(obj);
    expect(svg.startsWith('<g opacity="0.4">')).toBe(true);
    expect(svg.endsWith('</g>')).toBe(true);
  });

  it('should not wrap fully opaque objects', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'rect',
      width: 100,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
    };
    expect(canvasObjectToSvgElement(obj).startsWith('<g')).toBe(false);
  });

  it('should include transform with translate', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'rect',
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
    };
    const svg = canvasObjectToSvgElement(obj);
    expect(svg).toContain('transform="translate(10,20)"');
  });

  it('should include rotation in transform', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'rect',
      x: 0,
      y: 0,
      rotation: 45,
      width: 100,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
    };
    const svg = canvasObjectToSvgElement(obj);
    expect(svg).toContain('rotate(45)');
  });

  it('should include scale in transform when not 1:1', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'rect',
      x: 0,
      y: 0,
      scaleX: 2,
      scaleY: 0.5,
      width: 100,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
    };
    const svg = canvasObjectToSvgElement(obj);
    expect(svg).toContain('scale(2,0.5)');
  });

  it('should not include scale when 1:1', () => {
    const obj: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'rect',
      x: 0,
      y: 0,
      width: 100,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
    };
    const svg = canvasObjectToSvgElement(obj);
    expect(svg).not.toContain('scale(');
  });

  it('should dispatch to the correct converter per type', () => {
    const text: CanvasText = {
      ...baseObj,
      type: 'text',
      text: 'Hi',
      fontSize: 12,
      fontFamily: 'Sans',
      fontStyle: 'normal',
      fill: '#000',
      width: 100,
      align: 'left',
    };
    expect(canvasObjectToSvgElement(text)).toContain('<text');

    const path: CanvasPath = {
      ...baseObj,
      type: 'path',
      points: [0, 0, 10, 10],
      stroke: '#000',
      strokeWidth: 1,
      closed: false,
      tension: 0,
    };
    expect(canvasObjectToSvgElement(path)).toContain('<path');
  });
});

// ─────────────────────────────────────────────────────────────────────────
// buildSvgDocument
// ─────────────────────────────────────────────────────────────────────────

describe('buildSvgDocument', () => {
  it('should produce a valid SVG document with header and layers', () => {
    const obj: CanvasShape = {
      ...baseObj,
      layerId: 'layer-1',
      type: 'shape',
      shapeType: 'rect',
      x: 10,
      y: 10,
      width: 100,
      height: 100,
      stroke: '#000',
      strokeWidth: 1,
    };
    const config = makeConfig([obj]);
    const svg = buildSvgDocument(config);

    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('viewBox=');
    expect(svg).toContain(`<g id="layer-1"`);
    expect(svg).toContain('<rect');
    expect(svg).toContain('</svg>');
  });

  it('should skip hidden layers', () => {
    const hiddenLayer: CanvasLayer = {
      ...defaultLayer,
      id: 'hidden',
      visible: false,
    };
    const obj: CanvasShape = {
      ...baseObj,
      layerId: 'hidden',
      type: 'shape',
      shapeType: 'rect',
      width: 50,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
    };
    const config = makeConfig([obj], [hiddenLayer]);
    const svg = buildSvgDocument(config);
    expect(svg).not.toContain('<g id="hidden"');
  });

  it('should skip layers with no visible objects', () => {
    const config = makeConfig([], [defaultLayer]);
    const svg = buildSvgDocument(config);
    expect(svg).not.toContain('<g id="layer-1"');
  });

  it('should sort layers by order', () => {
    const layer1: CanvasLayer = { ...defaultLayer, id: 'bg', order: 0 };
    const layer2: CanvasLayer = {
      ...defaultLayer,
      id: 'fg',
      name: 'FG',
      order: 1,
    };
    const obj1: CanvasShape = {
      ...baseObj,
      layerId: 'bg',
      type: 'shape',
      shapeType: 'rect',
      width: 50,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
    };
    const obj2: CanvasShape = {
      ...baseObj,
      id: 'y',
      layerId: 'fg',
      type: 'shape',
      shapeType: 'rect',
      width: 50,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
    };
    const config = makeConfig([obj1, obj2], [layer2, layer1]);
    const svg = buildSvgDocument(config);
    const bgIdx = svg.indexOf('<g id="bg"');
    const fgIdx = svg.indexOf('<g id="fg"');
    expect(bgIdx).toBeLessThan(fgIdx);
  });

  it('should include layer opacity attribute', () => {
    const layer: CanvasLayer = { ...defaultLayer, opacity: 0.5 };
    const obj: CanvasShape = {
      ...baseObj,
      layerId: 'layer-1',
      type: 'shape',
      shapeType: 'rect',
      width: 50,
      height: 50,
      stroke: '#000',
      strokeWidth: 1,
    };
    const config = makeConfig([obj], [layer]);
    const svg = buildSvgDocument(config);
    expect(svg).toContain('opacity="0.5"');
  });
});

describe('matching the canvas', () => {
  const tf = 'transform="translate(0,0)"';
  const fixed: TextMeasurer = (text) => ({
    width: Array.from(text).length * 10,
    ascent: 16,
    descent: 4,
  });
  const text: CanvasText = {
    ...baseObj,
    type: 'text',
    text: 'one two three',
    fontSize: 20,
    fontFamily: 'Lato',
    fontStyle: 'normal',
    fill: '#000',
    width: 0,
    align: 'left',
  };

  describe('text', () => {
    it('wraps with the measure it is given, one tspan per line', () => {
      const svg = canvasTextToSvg({ ...text, width: 80 }, tf, {
        measureText: fixed,
      });
      expect(svg.match(/<tspan/g)).toHaveLength(2);
      expect(svg).toContain('>one two</tspan>');
      expect(svg).toContain('>three</tspan>');
    });

    it('places baselines as the canvas does', () => {
      const svg = canvasTextToSvg({ ...text, width: 80, lineHeight: 1.5 }, tf, {
        measureText: fixed,
      });
      // (ascent - descent) / 2 + lineHeight / 2, then one line height apart.
      expect(svg).toContain('y="21"');
      expect(svg).toContain('y="51"');
    });

    it('centres in the widest line when no width is set', () => {
      const svg = canvasTextToSvg(
        { ...text, text: 'abcd\nab', align: 'center' },
        tf,
        { measureText: fixed },
      );
      expect(svg).toContain('x="20"');
      expect(svg).toContain('text-anchor="middle"');
    });

    it('spaces letters and draws an outline behind the fill', () => {
      const svg = canvasTextToSvg(
        { ...text, letterSpacing: 3, stroke: '#fff', strokeWidth: 2 },
        tf,
      );
      expect(svg).toContain('letter-spacing="3" style="font-kerning:none"');
      expect(svg).toContain('stroke="#fff"');
      expect(svg).toContain('stroke-width="2"');
      expect(svg).toContain('paint-order="stroke"');
    });

    it('leaves out spacing and outlines it does not have', () => {
      const svg = canvasTextToSvg(text, tf);
      expect(svg).not.toContain('letter-spacing');
      expect(svg).not.toContain('font-kerning');
      expect(svg).not.toContain('stroke');
    });

    it('names the font the reader has', () => {
      const svg = canvasTextToSvg(text, tf, {
        mapFontFamily: () => 'Lato Regular',
      });
      expect(svg).toContain('font-family="&#39;Lato Regular&#39;"');
    });

    it('quotes the names of fonts, or a number in one makes it no name', () => {
      const svg = canvasTextToSvg(
        { ...text, fontFamily: 'Source Sans 3, serif' },
        tf,
      );
      expect(svg).toContain('font-family="&#39;Source Sans 3&#39;,serif"');
    });

    it('escapes what it writes', () => {
      const svg = canvasTextToSvg(
        { ...text, text: '<b>', fontFamily: 'a"<b', fill: '"><x' },
        tf,
      );
      expect(svg).toContain('&lt;b&gt;');
      expect(svg).toContain('font-family="&#39;a&lt;b&#39;"');
      expect(svg).toContain('fill="&quot;&gt;&lt;x"');
    });
  });

  describe('images', () => {
    const image: CanvasImage = {
      ...baseObj,
      type: 'image',
      src: 'media://a.png',
      width: 100,
      height: 50,
    };
    const resolveImage = () => 'data:image/png;base64,AAAA';

    it('shows what the resolver gives it, stretched by default', () => {
      const svg = canvasImageToSvg(image, tf, { resolveImage });
      expect(svg).toContain('href="data:image/png;base64,AAAA"');
      expect(svg).toContain('preserveAspectRatio="none"');
    });

    it('draws a placeholder when the resolver has nothing', () => {
      const svg = canvasImageToSvg(image, tf, { resolveImage: () => null });
      expect(svg).toContain('<rect');
      expect(svg).not.toContain('<image');
    });

    it('rounds a placeholder too', () => {
      const svg = canvasImageToSvg({ ...image, cornerRadius: 9 }, tf);
      expect(svg).toContain('rx="9"');
    });

    it.each([
      ['cover', 'xMidYMid slice'],
      ['contain', 'xMidYMid meet'],
      ['fill', 'none'],
    ] as const)('maps fit %s', (fit, expected) => {
      const svg = canvasImageToSvg({ ...image, fit }, tf, { resolveImage });
      expect(svg).toContain(`preserveAspectRatio="${expected}"`);
    });

    it('puts a part of an image where it belongs, without fitting it again', () => {
      const part = { href: 'data:image/png;base64,AA', x: 20, y: 10, width: 30, height: 40 };
      const svg = canvasImageToSvg({ ...image, fit: 'cover' }, tf, {
        resolveImage: () => part,
      });
      expect(svg).toContain('x="20" y="10" width="30" height="40"');
      expect(svg).toContain('preserveAspectRatio="none"');
      expect(svg).not.toContain('<clipPath');
    });

    it('keeps a part that ends past the box inside it', () => {
      const part = { href: 'data:image/png;base64,AA', x: -1, y: 0, width: 50, height: 50 };
      const svg = canvasImageToSvg(image, tf, { resolveImage: () => part });
      expect(svg).toContain('<rect width="100" height="50"/></clipPath>');
    });

    it('clips to rounded corners', () => {
      const svg = canvasImageToSvg({ ...image, cornerRadius: 12 }, tf, {
        resolveImage,
      });
      expect(svg).toContain('<clipPath');
      expect(svg).toContain('rx="12"');
      expect(svg).toContain('clip-path="url(#');
    });

    it('rounds the picture and not the box it is fitted into', () => {
      const round: CanvasImage = { ...image, fit: 'contain', cornerRadius: 40 };
      const imageSize = () => ({ width: 300, height: 300 });
      const svg = canvasImageToSvg(round, tf, { resolveImage, imageSize });
      expect(svg).toContain(
        '<rect x="25" y="0" width="50" height="50" rx="25"/></clipPath>',
      );
      // It fills its box in any other case, and the box is all there is to go by
      // when nobody knows the size.
      const box = '<rect width="100" height="50" rx="25"/></clipPath>';
      const cover = { ...round, fit: 'cover' } as const;
      expect(
        canvasImageToSvg(cover, tf, { resolveImage, imageSize }),
      ).toContain(box);
      expect(canvasImageToSvg(round, tf, { resolveImage })).toContain(box);
    });
  });

  describe('gradients', () => {
    const shape = (extra: Partial<CanvasShape>): CanvasShape => ({
      ...baseObj,
      type: 'shape',
      shapeType: 'rect',
      width: 200,
      height: 100,
      fill: 'linear-gradient(45deg, #fff, #000)',
      stroke: '#000',
      strokeWidth: 0,
      ...extra,
    });
    const attributes = (svg: string, element: string): Record<string, number> => {
      const tag = new RegExp(`<${element} [^>]*>`).exec(svg)?.[0] ?? '';
      expect(tag).toContain('gradientUnits="userSpaceOnUse"');
      return Object.fromEntries(
        [...tag.matchAll(/ (\w+)="(-?[\d.]+)"/g)].map(([, name, value]) => [
          name,
          Number(value),
        ]),
      );
    };

    it('runs across the shape as the canvas does, whatever its proportions', () => {
      const line = attributes(
        canvasShapeToSvg(shape({}), ''),
        'linearGradient',
      );
      const { start, end } = linearGradientLine(45, 200, 100, { x: 100, y: 50 });
      expect(line['x1']).toBeCloseTo(start.x);
      expect(line['y1']).toBeCloseTo(start.y);
      expect(line['x2']).toBeCloseTo(end.x);
      expect(line['y2']).toBeCloseTo(end.y);
    });

    it('runs across a polygon where its points are, not its stored size', () => {
      const line = attributes(
        canvasShapeToSvg(
          shape({
            shapeType: 'polygon',
            points: [100, 100, 300, 100, 300, 200],
            width: 10,
            height: 10,
          }),
          '',
        ),
        'linearGradient',
      );
      const { start, end } = linearGradientLine(45, 200, 100, { x: 200, y: 150 });
      expect(line['x1']).toBeCloseTo(start.x);
      expect(line['y1']).toBeCloseTo(start.y);
      expect(line['x2']).toBeCloseTo(end.x);
      expect(line['y2']).toBeCloseTo(end.y);
    });

    it('centres on an ellipse, which draws around its origin', () => {
      const line = attributes(
        canvasShapeToSvg(shape({ shapeType: 'ellipse' }), ''),
        'linearGradient',
      );
      const { start } = linearGradientLine(45, 200, 100, { x: 0, y: 0 });
      expect(line['x1']).toBeCloseTo(start.x);
      expect(line['y1']).toBeCloseTo(start.y);
    });

    it('leaves out what is no colour, so the others are drawn', () => {
      const fill = 'linear-gradient(#002395 0% 33%, 40%, #ffff00000, tan)';
      const svg = canvasShapeToSvg(shape({ fill }), '');
      expect(svg.match(/<stop [^>]*>/g)).toEqual([
        '<stop offset="0%" stop-color="#002395"/>',
        '<stop offset="33%" stop-color="#002395"/>',
        '<stop offset="100%" stop-color="tan"/>',
      ]);
    });

    it('reaches the corners with a radial gradient, as the canvas does', () => {
      const circle = attributes(
        canvasShapeToSvg(
          shape({ fill: 'radial-gradient(circle, #fff, #000)' }),
          '',
        ),
        'radialGradient',
      );
      expect(circle['cx']).toBe(100);
      expect(circle['cy']).toBe(50);
      expect(circle['r']).toBeCloseTo(Math.hypot(200, 100) / 2);
    });
  });

  describe('colours', () => {
    const NEW = 'rgb(255 0 0 / 50%)';
    const PLAIN = 'rgba(255, 0, 0, 0.5)';
    const SIZE = { width: 50, height: 50 };
    const path = { points: [0, 0, 50, 50, 0, 50], closed: true, tension: 0 };

    it.each<[string, Record<string, unknown>, string[]]>([
      [
        'a shape',
        { type: 'shape', shapeType: 'rect', ...SIZE, fill: NEW, stroke: NEW },
        [`fill="${PLAIN}"`, `stroke="${PLAIN}"`],
      ],
      [
        'an arrow',
        { type: 'shape', shapeType: 'arrow', ...SIZE, stroke: NEW },
        [`fill="${PLAIN}"`, `stroke="${PLAIN}"`],
      ],
      [
        'a path',
        { type: 'path', ...path, fill: NEW, stroke: NEW },
        [`fill="${PLAIN}"`, `stroke="${PLAIN}"`],
      ],
      [
        'ink',
        { type: 'path', ...path, pressures: [1, 1, 1], stroke: NEW },
        [`fill="${PLAIN}"`],
      ],
      [
        'a text',
        {
          type: 'text',
          text: 'a',
          fontSize: 10,
          fontFamily: 'Arial',
          fontStyle: 'normal',
          width: 0,
          align: 'left',
          fill: NEW,
          stroke: NEW,
        },
        [`fill="${PLAIN}"`, `stroke="${PLAIN}"`],
      ],
      ['a pin', { type: 'pin', label: 'a', color: NEW }, [`fill="${PLAIN}"`]],
      [
        'a gradient',
        {
          type: 'shape',
          shapeType: 'rect',
          ...SIZE,
          fill: `linear-gradient(#fff, ${NEW})`,
          stroke: '#000',
        },
        [`stop-color="${PLAIN}"`],
      ],
      [
        'a shadow',
        {
          type: 'shape',
          shapeType: 'rect',
          ...SIZE,
          fill: '#fff',
          stroke: '#000',
          shadow: { color: NEW, blur: 0, offsetX: 5, offsetY: 5 },
        },
        [`flood-color="${PLAIN}"`],
      ],
    ])('writes that of %s for every program', (_, fields, attributes) => {
      const object = { ...baseObj, strokeWidth: 2, ...fields };
      const svg = buildSvgDocument(
        makeConfig([
          { ...object, layerId: 'layer-1' } as unknown as CanvasObject,
        ]),
      );
      for (const attribute of attributes) expect(svg).toContain(attribute);
      expect(svg).not.toContain(NEW);
    });

    it('writes that of the page for every program', () => {
      const svg = buildSvgDocument({ ...makeConfig([]), background: NEW });
      expect(svg).toContain(`fill="${PLAIN}"/>`);
    });
  });

  describe('effects', () => {
    const rect: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'rect',
      width: 10,
      height: 10,
      stroke: '#000',
      strokeWidth: 1,
    };
    const shadow = { color: '#123', blur: 8, offsetX: 2, offsetY: 3 };

    it('draws a shadow, whose blur is twice the standard deviation', () => {
      const svg = canvasObjectToSvgElement({ ...rect, shadow });
      expect(svg).toContain('stdDeviation="4"');
      expect(svg).toContain('dx="2"');
      expect(svg).toContain('dy="3"');
      expect(svg).toContain('flood-color="#123"');
      expect(svg).toContain('flood-opacity="1"');
      expect(svg).toContain('filter="url(#');
    });

    it('leaves room for a shadow however far it falls', () => {
      const svg = canvasObjectToSvgElement({
        ...rect,
        shadow: { ...shadow, offsetX: 400 },
      });
      const area = /filterUnits="userSpaceOnUse" x="([^"]+)" y="[^"]+" width="([^"]+)"/.exec(
        svg,
      );
      expect(area).not.toBeNull();
      const [, x, width] = area as RegExpExecArray;
      expect(Number(x) + Number(width)).toBeGreaterThanOrEqual(410);
    });

    it('gives a line a shadow, though it has no height to take a share of', () => {
      const svg = canvasObjectToSvgElement({
        ...rect,
        shapeType: 'line',
        height: 0,
        shadow,
      });
      expect(svg).toContain('filterUnits="userSpaceOnUse"');
    });

    it('casts nothing from an object that draws nothing', () => {
      const svg = canvasObjectToSvgElement({
        ...rect,
        shapeType: 'polygon',
        shadow,
      });
      expect(svg).not.toContain('<filter');
    });

    it('applies a blend mode', () => {
      const svg = canvasObjectToSvgElement({ ...rect, blendMode: 'multiply' });
      expect(svg).toContain('mix-blend-mode:multiply');
    });

    it('wraps opacity and effects around the transformed element', () => {
      const svg = canvasObjectToSvgElement({
        ...rect,
        opacity: 0.5,
        blendMode: 'screen',
        shadow: { ...shadow, opacity: 0.25 },
      });
      expect(svg).toContain('flood-opacity="0.25"');
      expect(svg).toMatch(
        /<g filter="url\(#[^"]+\)" style="mix-blend-mode:screen"><rect transform=/,
      );
    });

    it('fades an object before its shadow falls, so the shadow shows through', () => {
      const svg = canvasObjectToSvgElement({ ...rect, opacity: 0.5, shadow });
      expect(svg).toMatch(
        /<filter [^>]*color-interpolation-filters="sRGB"><feComponentTransfer result="faded"><feFuncA type="linear" slope="0\.5"\/><\/feComponentTransfer><feGaussianBlur in="faded" /,
      );
      expect(svg).not.toContain(' opacity=');
      expect(canvasObjectToSvgElement({ ...rect, shadow })).not.toContain(
        'feComponentTransfer',
      );
    });

    it.each([
      { scaleX: 2, scaleY: 3, dx: 4, dy: 9, blur: 16 },
      { scaleX: 0.5, scaleY: 0.5, dx: 1, dy: 1.5, blur: 4 },
      // One that is flipped either way counts as upside down, as on the canvas.
      { scaleX: -1, scaleY: 1, dx: 2, dy: -3, blur: 8 },
      { scaleX: 1, scaleY: -2, dx: 2, dy: -6, blur: 8 },
      { scaleX: -1, scaleY: -1, dx: 2, dy: 3, blur: 8 },
    ])(
      'scales a shadow with its object: $scaleX by $scaleY',
      ({ scaleX, scaleY, dx, dy, blur }) => {
        const scaled = { ...rect, scaleX, scaleY, shadow };
        expect(canvasObjectToSvgElement(scaled)).toContain(
          `stdDeviation="${blur / 2}"/><feOffset dx="${dx}" dy="${dy}" `,
        );
        const ink = canvasObjectBounds(scaled);
        const painted = canvasPaintedBounds(scaled);
        const right = (area: typeof ink) => (area ? area.x + area.width : NaN);
        expect(right(painted) - right(ink)).toBeCloseTo(dx + blur * 1.5);
        expect((ink?.y ?? NaN) - (painted?.y ?? NaN)).toBeCloseTo(
          blur * 1.5 - dy,
        );
      },
    );

    it('gives pins none: they have a fixed look', () => {
      const pin: CanvasPin = {
        ...baseObj,
        type: 'pin',
        label: 'a',
        icon: 'place',
        color: '#f00',
        shadow,
        blendMode: 'multiply',
      };
      const svg = canvasObjectToSvgElement(pin);
      expect(svg).not.toContain('filter');
      expect(svg).not.toContain('mix-blend-mode');
    });

    it('keeps a blend mode to its layer, as on the canvas', () => {
      const plain = { ...rect, id: 'plain', layerId: 'layer-1' };
      const mixed: CanvasShape = { ...plain, id: 'm', blendMode: 'multiply' };
      expect(buildSvgDocument(makeConfig([plain, mixed]))).toContain(
        '<g id="layer-1" opacity="1" style="isolation:isolate">',
      );
      expect(buildSvgDocument(makeConfig([plain]))).toContain(
        '<g id="layer-1" opacity="1">',
      );
    });
  });

  describe('drawn as a picture of one area', () => {
    const shown = { x: 500, y: 400, width: 100, height: 100 };
    const shadow = { color: '#000', blur: 10, offsetX: 5, offsetY: -20 };
    const land: CanvasShape = {
      ...baseObj,
      id: 'land',
      layerId: 'layer-1',
      type: 'shape',
      shapeType: 'rect',
      width: 1400,
      height: 1000,
      stroke: 'none',
      strokeWidth: 0,
    };
    const near = { ...land, x: 460, y: 360, width: 200, height: 200 };
    const draw = (obj: CanvasObject, layer: Partial<CanvasLayer> = {}) =>
      buildSvgDocument(
        makeConfig([obj], [{ ...defaultLayer, ...layer }]),
        shown,
        { shown },
      );
    const CUT = 'filter="url(#canvas-shown)"';

    it('works out a shadow for that area and what falls into it', () => {
      // 1.5 times the blur, and the offset, to either side
      expect(draw({ ...land, shadow })).toContain(
        'filterUnits="userSpaceOnUse" x="480" y="365" width="140" height="170"',
      );
    });

    it('works out no more of a shadow than there is', () => {
      const small = { ...land, x: 540, y: 440, width: 10, height: 10, shadow };
      // The object with its shadow, and half of its longer side as a margin
      expect(draw(small)).toContain('x="507.5" y="382.5"');
    });

    it('stays near the area for a shadow from far away', () => {
      const far = { ...shadow, offsetX: 5000, offsetY: 5000 };
      expect(draw({ ...land, shadow: far })).toContain(
        'x="400" y="300" width="300" height="300"',
      );
    });

    it.each<[string, Partial<CanvasShape>]>([
      ['a faded object', { opacity: 0.5 }],
      ['a blend mode', { blendMode: 'multiply' }],
    ])('cuts the group of %s that reaches far past it', (_, effect) => {
      expect(draw({ ...land, ...effect })).toContain(
        '<filter id="canvas-shown" filterUnits="userSpaceOnUse" x="500" y="400" width="100" height="100"',
      );
      expect(draw({ ...land, ...effect })).toContain(CUT);
      expect(draw({ ...near, ...effect })).not.toContain(CUT);
    });

    it('cuts a layer only if it is a group with an effect', () => {
      expect(draw(land)).not.toContain(CUT);
      expect(draw(land, { opacity: 0.5 })).toContain(
        `<g id="layer-1" opacity="0.5" ${CUT}>`,
      );
      expect(draw(near, { opacity: 0.5 })).not.toContain(CUT);
    });

    it('leaves a file that people open whole', () => {
      const faded = { ...land, opacity: 0.5, shadow };
      const svg = buildSvgDocument(makeConfig([faded]), shown);
      expect(svg).not.toContain('canvas-shown');
      expect(svg).toContain('x="-725" y="-750" width="2860" height="2465"');
    });
  });

  describe('lines and arrows', () => {
    const arrow: CanvasShape = {
      ...baseObj,
      type: 'shape',
      shapeType: 'arrow',
      width: 10,
      height: 0,
      points: [0, 0, 100, 0, 100, 40],
      stroke: '#000',
      strokeWidth: 16,
    };
    const headOf = (shape: CanvasShape): number[] | undefined =>
      /<polygon [^>]*points="([^"]*)"/
        .exec(canvasShapeToSvg(shape, tf))?.[1]
        .split(/[ ,]/)
        .map((number) => Math.round(Number(number)));

    it('turns the head to where the last piece of the line goes', () => {
      expect(headOf(arrow)).toEqual([100, 40, 95, 30, 105, 30]);
      const back = { ...arrow, points: [0, 0, -30, 0] };
      expect(headOf(back)).toEqual([-30, 0, -20, -5, -20, 5]);
    });

    it('outlines the head as thick as the line, or a thick line would hide it', () => {
      const svg = canvasShapeToSvg({ ...arrow, dash: [12, 6] }, tf);
      expect(svg.match(/stroke-width="16"/g)).toHaveLength(2);
      // Only the line has the dashes.
      expect(svg.match(/stroke-dasharray/g)).toHaveLength(1);
    });

    it('passes over points in the same place', () => {
      const double = { ...arrow, points: [0, 0, 0, 40, 0, 40] };
      expect(headOf(double)).toEqual([0, 40, -5, 30, 5, 30]);
      expect(headOf({ ...arrow, points: [7, 7, 7, 7] })?.slice(0, 2)).toEqual([
        7, 7,
      ]);
    });

    it('gives a line and a single point no head', () => {
      expect(headOf({ ...arrow, shapeType: 'line' })).toBeUndefined();
      expect(headOf({ ...arrow, points: [5, 5] })).toBeUndefined();
    });

    it('lets sharp corners stick out as far as the canvas does', () => {
      const shapes = ['rect', 'ellipse', 'line', 'arrow', 'polygon'] as const;
      for (const shapeType of shapes) {
        const svg = canvasShapeToSvg({ ...arrow, shapeType }, tf);
        expect(svg).toContain('stroke-miterlimit="10"');
      }
      const outlined = { ...text, stroke: '#fff', strokeWidth: 8 };
      expect(canvasTextToSvg(outlined, tf)).toContain('stroke-miterlimit="2"');
    });

    it('rounds a box no further than to a pill', () => {
      const pill: CanvasShape = {
        ...arrow,
        shapeType: 'rect',
        width: 340,
        height: 60,
        cornerRadius: 999,
      };
      expect(canvasShapeToSvg(pill, tf)).toContain('rx="30"');
    });
  });

  describe('bounds', () => {
    it('centres an ellipse on its position', () => {
      expect(
        canvasObjectBounds({
          ...baseObj,
          x: 100,
          y: 100,
          type: 'shape',
          shapeType: 'ellipse',
          width: 40,
          height: 20,
          stroke: '#000',
          strokeWidth: 0,
        }),
      ).toEqual({ x: 80, y: 90, width: 40, height: 20 });
    });

    it('measures text it wraps', () => {
      expect(canvasObjectBounds({ ...text, x: 5, width: 80 }, fixed)).toEqual({
        x: 5,
        y: 0,
        width: 80,
        height: 40,
      });
    });

    it('takes the width of the widest line without a fixed width', () => {
      expect(canvasObjectBounds(text, fixed)?.width).toBe(130);
    });

    it('covers a polygon or a line by its points', () => {
      expect(
        canvasObjectBounds({
          ...baseObj,
          x: 10,
          y: 10,
          type: 'shape',
          shapeType: 'polygon',
          width: 0,
          height: 0,
          points: [0, 0, 10, 0, 5, 8],
          stroke: '#000',
          strokeWidth: 0,
        }),
      ).toEqual({ x: 10, y: 10, width: 10, height: 8 });
      expect(
        canvasObjectBounds({
          ...baseObj,
          type: 'shape',
          shapeType: 'line',
          width: 30,
          height: 0,
          stroke: '#000',
          strokeWidth: 0,
        })?.width,
      ).toBe(30);
    });

    const shape = (extra: Partial<CanvasShape>): CanvasShape => ({
      ...baseObj,
      type: 'shape',
      shapeType: 'rect',
      width: 40,
      height: 20,
      stroke: '#000',
      strokeWidth: 0,
      ...extra,
    });

    it('draws back from the position of a flipped object', () => {
      const image: CanvasImage = {
        ...baseObj,
        x: 100,
        y: 100,
        type: 'image',
        src: 'x',
        width: 40,
        height: 20,
      };
      expect(canvasObjectBounds({ ...image, scaleX: -1 })).toEqual({
        x: 60,
        y: 100,
        width: 40,
        height: 20,
      });
      expect(canvasObjectBounds(shape({ x: 100, y: 100, scaleY: -2 }))).toEqual(
        { x: 100, y: 60, width: 40, height: 40 },
      );
      expect(
        canvasObjectBounds(
          shape({ x: 100, y: 100, shapeType: 'ellipse', scaleX: -1 }),
        ),
      ).toEqual({ x: 80, y: 90, width: 40, height: 20 });
      expect(canvasObjectBounds({ ...text, x: 200, scaleX: -1 }, fixed)).toEqual(
        expect.objectContaining({ x: 70, width: 130 }),
      );
    });

    it('takes in half a stroke, which scales with its object', () => {
      expect(canvasObjectBounds(shape({ strokeWidth: 4 }))).toEqual({
        x: -2,
        y: -2,
        width: 44,
        height: 24,
      });
      expect(canvasObjectBounds(shape({ strokeWidth: 4, scaleX: 3 }))).toEqual({
        x: -6,
        y: -2,
        width: 132,
        height: 24,
      });
      expect(
        canvasObjectBounds(shape({ shapeType: 'line', strokeWidth: 8 })),
      ).toEqual({ x: -4, y: -4, width: 48, height: 8 });
      expect(
        canvasObjectBounds(
          shape({ shapeType: 'polygon', points: [0, 0, 10, 0], strokeWidth: 8 }),
        ),
      ).toEqual({ x: -4, y: -4, width: 18, height: 8 });
    });

    it('leaves out a stroke that does not show', () => {
      for (const stroke of ['transparent', 'none', '']) {
        expect(canvasObjectBounds(shape({ stroke, strokeWidth: 4 }))).toEqual({
          x: 0,
          y: 0,
          width: 40,
          height: 20,
        });
      }
    });

    it('takes in the head of an arrow, however thin its line', () => {
      const around = (strokeWidth: number) => {
        const bounds = canvasObjectBounds(
          shape({ shapeType: 'arrow', strokeWidth }),
        );
        return (
          bounds && Object.values(bounds).map((n) => Math.round(n * 10) / 10)
        );
      };
      // The head is 10 wide, and the outline adds to it
      expect(around(0)).toEqual([0, -5, 40, 10]);
      expect(around(2)).toEqual([-1, -6.6, 43.2, 13.2]);
      expect(around(30)).toEqual([-15, -29.3, 88.5, 58.5]);
    });

    it('takes in the tips of sharp corners, unless they are cut off', () => {
      const spike = (width: number) =>
        canvasObjectBounds(
          shape({
            shapeType: 'polygon',
            points: [0, 100, width / 2, 0, width, 100],
            strokeWidth: 10,
          }),
        );
      // Half the width divided by the sine of half the angle
      const tip = 5 / Math.sin(Math.atan(20 / 100));
      expect(spike(40)?.y).toBeCloseTo(-tip);
      // Too sharp: the canvas cuts off a tip longer than ten times that
      expect(spike(10)?.y).toBeCloseTo(-5);
      // A line has no corner where it starts and ends
      const line = shape({
        shapeType: 'line',
        points: [0, 0, 40, 0, 0, 30],
        strokeWidth: 10,
      });
      expect(canvasObjectBounds(line)?.x).toBe(-5);
      expect(canvasObjectBounds(line)?.width).toBeGreaterThan(55);
    });

    it('takes in the outline of text', () => {
      expect(
        canvasObjectBounds(
          { ...text, width: 80, stroke: '#000', strokeWidth: 6 },
          fixed,
        ),
      ).toEqual({ x: -3, y: -3, width: 86, height: 46 });
    });

    it('paints as far as a shadow reaches, faded out at 1.5 blurs', () => {
      const object = shape({
        x: 100,
        y: 100,
        shadow: { color: '#000', blur: 10, offsetX: 50, offsetY: -30 },
      });
      expect(canvasObjectBounds(object)).toEqual({
        x: 100,
        y: 100,
        width: 40,
        height: 20,
      });
      expect(canvasPaintedBounds(object)).toEqual({
        x: 100,
        y: 55,
        width: 105,
        height: 65,
      });
      expect(canvasPaintedBounds(shape({ x: 7 }))?.x).toBe(7);
    });

    it('leaves out a shadow with no opacity', () => {
      const object = shape({
        shadow: { color: '#000', blur: 10, offsetX: 500, offsetY: 0, opacity: 0 },
      });
      expect(canvasPaintedBounds(object)).toEqual(canvasObjectBounds(object));
    });

    it('has nothing for an object scaled away, which draws nothing', () => {
      expect(canvasObjectBounds(shape({ scaleX: 0 }))).toBeNull();
      expect(canvasObjectBounds(shape({ scaleY: 0 }))).toBeNull();
      const lost = shape({ x: 5000, y: 5000, scaleX: 0, layerId: 'layer-1' });
      expect(computeSvgViewBox(makeConfig([lost]), [defaultLayer]).vX).toBe(-20);
    });

    it('takes in where a smoothed path curves past its points', () => {
      const corner: CanvasPath = {
        ...baseObj,
        type: 'path',
        points: [0, 0, 100, 0, 100, 100],
        stroke: '#000',
        strokeWidth: 0,
        tension: 1,
        closed: false,
      };
      expect(canvasObjectBounds(corner)).toEqual({
        x: 0,
        y: -50,
        width: 150,
        height: 150,
      });
      const straight = { x: 0, y: 0, width: 100, height: 100 };
      expect(canvasObjectBounds({ ...corner, tension: 0 })).toEqual(straight);
      expect(canvasObjectBounds({ ...corner, tension: -1 })).toEqual(straight);
      // Stored data can be missing any field.
      const untensioned = { ...corner, tension: undefined as unknown as number };
      expect(canvasObjectBounds(untensioned)).toEqual(straight);
    });

    it('takes in the curves of ink that swells', () => {
      const ink: CanvasPath = {
        ...baseObj,
        type: 'path',
        points: [0, 0, 100, 0, 100, 100],
        pressures: [1, 1, 1],
        stroke: '#000',
        strokeWidth: 0,
        tension: 1,
        closed: false,
      };
      expect(canvasObjectBounds(ink)).toEqual({
        x: 0,
        y: -50,
        width: 150,
        height: 150,
      });
    });

    it('takes in the curve back to the start of a closed path', () => {
      const square: CanvasPath = {
        ...baseObj,
        type: 'path',
        points: [0, 0, 100, 0, 100, 100, 0, 100],
        stroke: '#000',
        strokeWidth: 0,
        tension: 1,
        closed: false,
      };
      expect(canvasObjectBounds(square)?.x).toBe(0);
      expect(canvasObjectBounds({ ...square, closed: true })?.x).toBe(-50);
      // Ink that swells is never closed, whatever the path says
      const ink = { ...square, closed: true, pressures: [1, 1, 1, 1] };
      expect(canvasObjectBounds(ink)?.x).toBe(0);
    });

    it('casts a shadow the same way, whatever the object has turned to', () => {
      const object = shape({
        rotation: 90,
        shadow: { color: '#000', blur: 0, offsetX: 100, offsetY: 0 },
      });
      const painted = canvasPaintedBounds(object);
      expect(painted?.x).toBeCloseTo(-20);
      expect(painted?.width).toBeCloseTo(120);
      expect(painted?.height).toBeCloseTo(40);
    });

    it('fits the view around what a shadow paints', () => {
      const { vX, vW } = computeSvgViewBox(
        makeConfig([
          shape({
            layerId: 'layer-1',
            shadow: { color: '#000', blur: 0, offsetX: 300, offsetY: 0 },
          }),
        ]),
        [defaultLayer],
      );
      expect(vX).toBe(-20);
      expect(vW).toBe(380);
    });

    it('has nothing for a polygon without points', () => {
      expect(
        canvasObjectBounds({
          ...baseObj,
          type: 'shape',
          shapeType: 'polygon',
          width: 0,
          height: 0,
          stroke: '#000',
          strokeWidth: 1,
        }),
      ).toBeNull();
    });
  });
});
