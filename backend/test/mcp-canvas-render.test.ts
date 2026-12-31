/**
 * `render_canvas` and `save_canvas_image`, drawing for real with the rasteriser
 * and the bundled fonts. The image's pixels are read back with sharp, because
 * "it returned a PNG" would pass for a blank page.
 */
import { describe, it, expect, beforeAll, afterEach, mock, spyOn } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CANVAS_BUNDLED_FONTS,
  tabCanvasId,
  writeCanvasEdit,
  type CanvasEdit,
  type CanvasImage,
  type CanvasLayer,
  type CanvasObject,
  type CanvasPin,
  type CanvasShape,
  type CanvasText,
} from '@inkweld/canvas';
import { Resvg } from '@resvg/resvg-wasm';
import sharp from 'sharp';
import * as Y from 'yjs';
import '../src/mcp';
import { QuotaExceededError } from '../src/errors';
import { handleMcpRequest } from '../src/mcp/mcp.handler';
import { MCP_PROTOCOL_VERSION, META_KEYS } from '../src/mcp/mcp.types';
import { MCP_PERMISSIONS } from '../src/mcp/mcp-permissions';
import {
  MAX_RENDERS_IN_PROGRESS,
  MAX_RENDERS_IN_PROGRESS_ON_SERVER,
  MAX_RENDERS_PER_MINUTE,
  RENDER_PLACE_LIFETIME_MS,
  withRenderPlace,
} from '../src/mcp/tools/canvas-render.tools';
import { registerCanvasRenderAssets } from '../src/services/canvas-render/assets';
import { fileCanvasRenderAssets } from '../src/services/canvas-render/assets.file';
import { CanvasFontSet, readFontPack } from '../src/services/canvas-render/font-set';
import {
  loadCanvasImages,
  MAX_COPIED_IMAGE_BYTES,
  MAX_RENDER_TOTAL_IMAGE_BYTES,
} from '../src/services/canvas-render/images';
import {
  MAX_RENDER_IMAGE_BYTES,
  MAX_RENDER_IMAGE_PIXELS,
} from '../src/services/canvas-render/raster-image';
import { parseFontMetrics, readFontFamily } from '../src/services/canvas-render/ttf';
import { FileStorageService } from '../src/services/file-storage.service';
import { imageService } from '../src/services/image.service';
import { projectService } from '../src/services/project.service';
import { quotaService } from '../src/services/quota.service';
import { yjsService } from '../src/services/yjs.service';
import { mapWithConcurrency } from '../src/utils/concurrency';

const READ = [MCP_PERMISSIONS.READ_ELEMENTS];
const WRITE = [MCP_PERMISSIONS.READ_ELEMENTS, MCP_PERMISSIONS.WRITE_ELEMENTS];

interface ToolJson {
  result?: {
    tools?: { name: string }[];
    content?: { type: string; text?: string; data?: string; mimeType?: string }[];
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
  };
  error?: { message: string };
}

/** Whose account a call is made as. */
let account = 'u1';

async function rpc(
  method: string,
  params: Record<string, unknown>,
  permissions: string[] = READ
): Promise<ToolJson> {
  const mcpContext = {
    type: 'oauth',
    userId: account,
    username: 'alice',
    grants: [
      { projectId: 'id-novel', username: 'alice', slug: 'novel', role: 'editor', permissions },
    ],
  };
  const body = {
    jsonrpc: '2.0',
    method,
    id: 1,
    params: {
      ...params,
      _meta: {
        [META_KEYS.protocolVersion]: MCP_PROTOCOL_VERSION,
        [META_KEYS.clientInfo]: { name: 'test', version: '1.0.0' },
        [META_KEYS.clientCapabilities]: {},
      },
    },
  };
  const c = {
    req: { header: () => undefined, json: async () => body },
    get: (key: string) => (key === 'mcpContext' ? mcpContext : {}),
    json: (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status }),
  };
  const res = await handleMcpRequest(c as never);
  return (await res.json()) as ToolJson;
}

function call(name: string, args: Record<string, unknown> = {}, permissions: string[] = READ) {
  return rpc(
    'tools/call',
    { name, arguments: { project: 'alice/novel', elementId: 'map', ...args } },
    permissions
  );
}

const ELEMENTS = [
  { id: 'map', name: 'Cover', type: 'CANVAS', parentId: null, level: 0, order: 0 },
  { id: 'doc', name: 'Chapter', type: 'ITEM', parentId: null, level: 0, order: 1 },
];

const LAYER = { id: 'l1', name: 'Layer', visible: true, locked: false, opacity: 1, order: 0 };
const PAGE = {
  id: 'page',
  name: 'Page',
  kind: 'canvas' as const,
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  visible: true,
};

const base = {
  layerId: 'l1',
  x: 0,
  y: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  visible: true,
  locked: false,
};

const rect = (id: string, x: number, y: number, fill: string): CanvasObject => ({
  ...base,
  id,
  x,
  y,
  type: 'shape',
  shapeType: 'rect',
  width: 100,
  height: 100,
  fill,
  stroke: fill,
  strokeWidth: 0,
});

const text = (id: string, extra: Partial<CanvasText> = {}): CanvasText => ({
  ...base,
  id,
  type: 'text',
  text: 'Northreach',
  fontSize: 48,
  fontFamily: 'EB Garamond',
  fontStyle: 'bold',
  fill: '#000000',
  width: 0,
  align: 'left',
  ...extra,
});

const spies: Array<{ mockRestore: () => void }> = [];

afterEach(() => {
  while (spies.length > 0) spies.pop()?.mockRestore();
  account = 'u1';
});

function seed(edit: CanvasEdit = {}): Y.Doc {
  const doc = new Y.Doc();
  doc.getArray('elements').insert(0, ELEMENTS);
  writeCanvasEdit(Y, doc, 'map', { layers: [LAYER], ...edit });
  spies.push(
    spyOn(yjsService, 'getDocument').mockImplementation(((docId: string) =>
      docId === 'alice:novel:elements/'
        ? Promise.resolve({ doc })
        : Promise.reject(new Error(`unexpected doc ${docId}`))) as never)
  );
  return doc;
}

/** A media source with nothing in it, for images that never reach it. */
const NO_MEDIA = {
  read: () => Promise.resolve(null),
  findByMediaId: () => Promise.resolve(null),
  sizeOf: () => Promise.resolve(null),
};

function stubProject() {
  spies.push(
    spyOn(projectService, 'findById').mockResolvedValue({
      id: 'id-novel',
      userId: 'owner',
    } as never)
  );
}

function imageOf(json: ToolJson): Buffer {
  const image = json.result?.content?.find((c) => c.type === 'image');
  if (!image?.data) throw new Error(`no image in ${JSON.stringify(json)}`);
  expect(image.mimeType).toBe('image/png');
  return Buffer.from(image.data, 'base64');
}

async function pixelAt(png: Buffer, x: number, y: number): Promise<[number, number, number]> {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const at = (y * info.width + x) * info.channels;
  return [data[at], data[at + 1], data[at + 2]];
}

/** How many pixels differ from white in an area: is anything drawn there? */
async function inkIn(
  png: Buffer,
  area: { left: number; top: number; width: number; height: number }
): Promise<number> {
  const { data, info } = await sharp(png)
    .extract(area)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let count = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i] < 200) count++;
  }
  return count;
}

const warningsOf = (json: ToolJson) =>
  (json.result?.structuredContent?.warnings as string[] | undefined) ?? [];

beforeAll(() => {
  registerCanvasRenderAssets(fileCanvasRenderAssets);
});

describe('render_canvas', () => {
  it('is offered with read access, and saving only with write access', async () => {
    const names = (json: ToolJson) => json.result?.tools?.map((t) => t.name) ?? [];
    const read = names(await rpc('tools/list', {}, READ));
    expect(read).toContain('render_canvas');
    expect(read).not.toContain('save_canvas_image');
    expect(names(await rpc('tools/list', {}, WRITE))).toContain('save_canvas_image');
  });

  it('draws shapes where they are, at the size asked for', async () => {
    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [rect('red', 0, 0, '#ff0000'), rect('blue', 200, 100, '#0000ff')],
    });

    const json = await call('render_canvas', { maxSize: 400 });

    const png = imageOf(json);
    const { width, height } = await sharp(png).metadata();
    expect([width, height]).toEqual([400, 300]);
    expect(await pixelAt(png, 50, 50)).toEqual([255, 0, 0]);
    expect(await pixelAt(png, 250, 150)).toEqual([0, 0, 255]);
    expect(await pixelAt(png, 350, 250)).toEqual([255, 255, 255]);
    expect(json.result?.structuredContent).toMatchObject({
      elementId: 'map',
      elementName: 'Cover',
      shows: 'Page',
      image: { width: 400, height: 300, scale: 1 },
    });
  });

  it('paints the page colour under everything, white when it has none', async () => {
    seed({ frames: [PAGE], background: '#00ff00' });
    const png = imageOf(await call('render_canvas', { maxSize: 100 }));
    expect(await pixelAt(png, 10, 10)).toEqual([0, 255, 0]);
    spies.pop()?.mockRestore();

    seed({ frames: [PAGE] });
    const plain = imageOf(await call('render_canvas', { maxSize: 100 }));
    expect(await pixelAt(plain, 10, 10)).toEqual([255, 255, 255]);
  });

  it('places an ellipse by its centre', async () => {
    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [
        {
          ...base,
          id: 'dot',
          x: 100,
          y: 100,
          type: 'shape',
          shapeType: 'ellipse',
          width: 40,
          height: 40,
          fill: '#ff0000',
          stroke: '#ff0000',
          strokeWidth: 0,
        },
      ],
    });
    const png = imageOf(await call('render_canvas', { maxSize: 400 }));
    expect(await pixelAt(png, 100, 100)).toEqual([255, 0, 0]);
    expect(await pixelAt(png, 130, 130)).toEqual([255, 255, 255]);
  });

  describe('a close look at a part of something large', () => {
    const LAND = '#cde0a9';
    const land = (extra: Partial<CanvasShape> = {}): CanvasShape => ({
      ...(rect('land', 0, 0, LAND) as CanvasShape),
      width: 1400,
      height: 1000,
      ...extra,
    });
    /** 40 to each side of (1150, 780), on the far side of the land. */
    const town = (extra: Partial<CanvasShape> = {}): CanvasShape => ({
      ...(rect('town', 1150, 780, '#ff0000') as CanvasShape),
      shapeType: 'ellipse',
      width: 80,
      height: 80,
      ...extra,
    });
    const shadow = { color: '#000000', blur: 12, offsetX: 3, offsetY: 4, opacity: 0.4 };
    const half = { opacity: 0.5 };

    const LAND_RGB = [205, 224, 169];
    const TOWN_RGB = [255, 0, 0];
    const mix = (a: number[], b: number[]) => a.map((value, i) => (value + b[i]) / 2);
    const WHITE = [255, 255, 255];
    const cases: Array<[string, CanvasObject[], Partial<CanvasLayer>, number[], number[]]> = [
      ['with shadows', [land({ shadow }), town({ shadow })], {}, LAND_RGB, TOWN_RGB],
      ['with something faded on it', [land(), town(half)], {}, LAND_RGB, mix(LAND_RGB, TOWN_RGB)],
      [
        'faded, with a shadow on it',
        [land(half), town({ shadow })],
        {},
        mix(LAND_RGB, WHITE),
        TOWN_RGB,
      ],
      [
        'on a faded layer',
        [land({ shadow }), town({ shadow })],
        half,
        mix(LAND_RGB, WHITE),
        mix(TOWN_RGB, WHITE),
      ],
      [
        'with something mixed into it',
        [land({ shadow }), town({ blendMode: 'multiply' })],
        {},
        LAND_RGB,
        [205, 0, 0],
      ],
    ];

    it.each(cases)('shows it %s', async (_, upserts, layer, around, middle) => {
      seed({ layers: [{ ...LAYER, ...layer }], background: '#ffffff', upserts });
      const region = { x: 1050, y: 680, width: 200, height: 200 };
      const png = imageOf(await call('render_canvas', { region, maxSize: 200 }));
      const expectColour = async (x: number, y: number, expected: number[]) => {
        const seen = await pixelAt(png, x, y);
        // Halves are rounded one way or the other
        seen.forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThanOrEqual(1));
      };
      await expectColour(100, 100, middle);
      for (const at of [2, 197]) {
        await expectColour(at, 2, around);
        await expectColour(at, 197, around);
      }
    });
  });

  it.each(CANVAS_BUNDLED_FONTS)('draws text in %s', async (fontFamily) => {
    seed({ frames: [PAGE], background: '#ffffff', upserts: [text('t', { fontFamily, y: 20 })] });
    const json = await call('render_canvas', { maxSize: 400 });
    const png = imageOf(json);
    expect(await inkIn(png, { left: 0, top: 20, width: 300, height: 60 })).toBeGreaterThan(500);
    expect(warningsOf(json)).toEqual([]);
  });

  it.each([
    ['the soft line break of a slide', 'North\u000Breach'],
    ['a hyphen out of a PDF', 'North\u0002reach'],
    ['half a character', 'North\uD83Dreach'],
  ])('draws a text with %s in it', async (_, pasted) => {
    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [text('t', { text: pasted, y: 20 })],
    });
    const json = await call('render_canvas', { maxSize: 400 });
    const area = { left: 0, top: 20, width: 300, height: 60 };
    expect(await inkIn(imageOf(json), area)).toBeGreaterThan(500);
    expect(warningsOf(json)).toEqual([]);
  });

  it('wraps text at its width', async () => {
    const long = 'one two three four five six seven eight nine ten';
    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [text('t', { text: long, fontSize: 24, width: 200, fontStyle: 'normal' })],
    });
    const png = imageOf(await call('render_canvas', { maxSize: 400 }));
    // Several lines down, within the width, and nothing past it.
    expect(await inkIn(png, { left: 0, top: 60, width: 200, height: 40 })).toBeGreaterThan(100);
    expect(await inkIn(png, { left: 210, top: 0, width: 190, height: 300 })).toBe(0);
  });

  it('spaces letters by the letter spacing', async () => {
    const page = { left: 150, top: 0, width: 250, height: 100 };
    const narrow = { text: 'IIII', fontFamily: 'Lato', fontSize: 40 };

    seed({ frames: [PAGE], background: '#ffffff', upserts: [text('t', narrow)] });
    const plain = imageOf(await call('render_canvas', { maxSize: 400 }));
    expect(await inkIn(plain, page)).toBe(0);
    spies.pop()?.mockRestore();

    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [text('t', { ...narrow, letterSpacing: 60 })],
    });
    const spaced = imageOf(await call('render_canvas', { maxSize: 400 }));
    expect(await inkIn(spaced, page)).toBeGreaterThan(0);
  });

  it('spaces lines by the line height', async () => {
    const lines = 'one\ntwo';
    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [text('t', { text: lines, fontSize: 20, lineHeight: 4 })],
    });
    const png = imageOf(await call('render_canvas', { maxSize: 400 }));
    expect(await inkIn(png, { left: 0, top: 80, width: 200, height: 80 })).toBeGreaterThan(50);
    // The gap between the lines stays empty.
    expect(await inkIn(png, { left: 0, top: 58, width: 200, height: 24 })).toBe(0);
  });

  it('draws images from media, fitted to their box', async () => {
    const red = await sharp({
      create: { width: 40, height: 10, channels: 3, background: '#ff0000' },
    })
      .png()
      .toBuffer();
    spies.push(
      spyOn(FileStorageService.prototype, 'readProjectFile').mockImplementation((async (
        _u: string,
        _s: string,
        file: string
      ) => (file === 'wide.png' ? red : null)) as never)
    );
    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [
        {
          ...base,
          id: 'contain',
          type: 'image',
          src: 'media://wide.png',
          width: 100,
          height: 100,
          fit: 'contain',
        },
        {
          ...base,
          id: 'cover',
          x: 200,
          type: 'image',
          src: 'media://wide.png',
          width: 100,
          height: 100,
          fit: 'cover',
        },
      ],
    });

    const json = await call('render_canvas', { maxSize: 400 });

    const png = imageOf(json);
    expect(warningsOf(json)).toEqual([]);
    // Contained: letterboxed, so red only in the middle band.
    expect(await pixelAt(png, 50, 50)).toEqual([255, 0, 0]);
    expect(await pixelAt(png, 50, 5)).toEqual([255, 255, 255]);
    // Covered: fills the box to its corners.
    expect(await pixelAt(png, 205, 5)).toEqual([255, 0, 0]);
  });

  it('casts a shadow however far it falls from its object', async () => {
    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [
        {
          ...rect('r', 0, 0, '#ff0000'),
          shadow: { color: '#0000ff', blur: 0, offsetX: 200, offsetY: 100 },
        },
      ],
    });
    const png = imageOf(await call('render_canvas', { maxSize: 400 }));
    expect(await pixelAt(png, 50, 50)).toEqual([255, 0, 0]);
    expect(await pixelAt(png, 250, 150)).toEqual([0, 0, 255]);
  });

  it.each([1, 0.5])('keeps the colour of a shadow, from an object faded to %p', async (opacity) => {
    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [
        {
          ...rect('r', 0, 0, '#ff0000'),
          opacity,
          shadow: { color: '#336699', blur: 0, offsetX: 200, offsetY: 0, opacity: 0.5 },
        },
      ],
    });
    const png = imageOf(await call('render_canvas', { maxSize: 400 }));
    const strength = opacity / 2;
    const expected = [0x33, 0x66, 0x99].map((part) => 255 + (part - 255) * strength);
    const seen = await pixelAt(png, 250, 50);
    seen.forEach((part, i) => expect(Math.abs(part - expected[i])).toBeLessThan(2));
  });

  it('casts a shadow from a line, which has no height', async () => {
    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [
        {
          ...base,
          id: 'l',
          y: 50,
          type: 'shape',
          shapeType: 'line',
          width: 300,
          height: 0,
          stroke: '#ff0000',
          strokeWidth: 10,
          shadow: { color: '#0000ff', blur: 0, offsetX: 0, offsetY: 50 },
        },
      ],
    });
    const png = imageOf(await call('render_canvas', { maxSize: 400 }));
    expect(await pixelAt(png, 150, 50)).toEqual([255, 0, 0]);
    expect(await pixelAt(png, 150, 100)).toEqual([0, 0, 255]);
  });

  it('runs a gradient in the direction it names', async () => {
    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [
        {
          ...rect('g', 0, 0, 'linear-gradient(to right, #ff0000, #0000ff)'),
          width: 400,
          height: 100,
          stroke: '#000000',
        },
      ],
    });
    const png = imageOf(await call('render_canvas', { maxSize: 400 }));
    const [leftRed, , leftBlue] = await pixelAt(png, 5, 50);
    const [rightRed, , rightBlue] = await pixelAt(png, 395, 50);
    expect(leftRed).toBeGreaterThan(240);
    expect(leftBlue).toBeLessThan(15);
    expect(rightRed).toBeLessThan(15);
    expect(rightBlue).toBeGreaterThan(240);
  });

  it('draws colours in the newer notations of CSS', async () => {
    seed({
      frames: [PAGE],
      background: 'hsl(120deg 100% 50%)',
      upserts: [
        rect('see-through', 0, 0, 'rgb(255 0 0 / 20%)'),
        rect('name', 100, 0, 'rebeccapurple'),
        rect('perceived', 200, 0, 'oklch(0.7 0.15 200)'),
      ],
    });
    const png = imageOf(await call('render_canvas', { maxSize: 400 }));
    expect(await pixelAt(png, 350, 50)).toEqual([0, 255, 0]);
    expect(await pixelAt(png, 50, 50)).toEqual([51, 204, 0]);
    expect(await pixelAt(png, 150, 50)).toEqual([102, 51, 153]);
    expect(await pixelAt(png, 250, 50)).toEqual([0, 185, 195]);
  });

  it('draws the stripes of a flag, and leaves out what is no colour', async () => {
    const fill =
      'linear-gradient(0.25turn, #0000ff 0% 25%, #ffff00000, #ffffff 25% 75%, #ff0000 75% 100%)';
    seed({
      frames: [PAGE],
      upserts: [{ ...rect('flag', 0, 0, fill), width: 400, height: 100 }],
    });
    const png = imageOf(await call('render_canvas', { maxSize: 400 }));
    expect(await pixelAt(png, 90, 50)).toEqual([0, 0, 255]);
    expect(await pixelAt(png, 110, 50)).toEqual([255, 255, 255]);
    expect(await pixelAt(png, 290, 50)).toEqual([255, 255, 255]);
    expect(await pixelAt(png, 310, 50)).toEqual([255, 0, 0]);
  });

  it('draws an SVG from media', async () => {
    spies.push(
      spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#ff0000"/></svg>'
        ) as never
      )
    );
    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [{ ...base, id: 'i', type: 'image', src: 'media://a.svg', width: 100, height: 100 }],
    });
    const json = await call('render_canvas', { maxSize: 400 });
    expect(warningsOf(json)).toEqual([]);
    expect(await pixelAt(imageOf(json), 50, 50)).toEqual([255, 0, 0]);
  });

  it('looks up an image by id when its reference has no extension', async () => {
    const red = await sharp({
      create: { width: 4, height: 4, channels: 3, background: '#ff0000' },
    })
      .jpeg()
      .toBuffer();
    spies.push(
      spyOn(FileStorageService.prototype, 'listProjectFiles').mockResolvedValue([
        { filename: 'img-1.jpg', size: red.length },
      ] as never),
      spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(red as never)
    );
    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [{ ...base, id: 'i', type: 'image', src: 'media:img-1', width: 100, height: 100 }],
    });
    const json = await call('render_canvas', { maxSize: 400 });
    expect(warningsOf(json)).toEqual([]);
    const [r, g, b] = await pixelAt(imageOf(json), 50, 50);
    expect(r).toBeGreaterThan(240);
    expect(g).toBeLessThan(20);
    expect(b).toBeLessThan(20);
  });

  it('converts a WebP where sharp is available', async () => {
    const webp = await sharp({
      create: { width: 4, height: 4, channels: 3, background: '#0000ff' },
    })
      .webp({ lossless: true })
      .toBuffer();
    spies.push(
      spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(webp as never)
    );
    seed({
      frames: [PAGE],
      background: '#ffffff',
      upserts: [
        { ...base, id: 'i', type: 'image', src: 'media://a.webp', width: 100, height: 100 },
      ],
    });
    const json = await call('render_canvas', { maxSize: 400 });
    expect(warningsOf(json)).toEqual([]);
    expect(await pixelAt(imageOf(json), 50, 50)).toEqual([0, 0, 255]);
  });

  it('finds its way around an object with text where a number belongs', async () => {
    const damaged = {
      ...rect('b', 0, 0, '#0000ff'),
      x: '0,0)"/><g x="',
    } as unknown as CanvasObject;
    seed({ background: '#ffffff', upserts: [rect('a', 100, 100, '#ff0000'), damaged] });
    // All there is, 0 to 200 each way, and a margin of 20
    const png = imageOf(await call('render_canvas', { maxSize: 240 }));
    expect(await pixelAt(png, 170, 170)).toEqual([255, 0, 0]);
    expect(await pixelAt(png, 70, 70)).toEqual([0, 0, 255]);
  });

  describe('pins', () => {
    const pin = (extra: Partial<CanvasPin> = {}): CanvasPin => ({
      ...base,
      id: 'p',
      type: 'pin',
      x: 200,
      y: 200,
      label: 'Northreach',
      icon: 'place',
      color: '#e53935',
      ...extra,
    });
    /** Under the marker, where the canvas has the name too. */
    const under = { left: 160, top: 216, width: 80, height: 16 };

    it('shows their names, as the canvas does', async () => {
      seed({ frames: [PAGE], background: '#ffffff', upserts: [pin()] });
      const named = await call('render_canvas', { maxSize: 400 });
      expect(await inkIn(imageOf(named), under)).toBeGreaterThan(50);
      expect(warningsOf(named)).toEqual([]);

      seed({ frames: [PAGE], background: '#ffffff', upserts: [pin({ label: '' })] });
      const nameless = await call('render_canvas', { maxSize: 400 });
      expect(await inkIn(imageOf(nameless), under)).toBe(0);
    });

    it('says when it has no letters for a name', async () => {
      seed({ frames: [PAGE], upserts: [pin({ label: '第三の港' })] });
      const [warning, ...more] = warningsOf(await call('render_canvas'));
      expect(warning).toContain('Pin "p" has characters the server\'s fonts lack');
      expect(warning).toContain('第 三 の 港');
      expect(more).toEqual([]);
    });
  });

  describe('warnings', () => {
    const image = (src: string): CanvasImage => ({
      ...base,
      id: 'i',
      type: 'image',
      src,
      width: 50,
      height: 50,
    });

    /** What becomes of one image on the page. */
    const load = async (src: string, media = NO_MEDIA) => {
      const place = image(src);
      const view = { region: PAGE, scale: 1 };
      const { resolve, warnings } = await loadCanvasImages([place], media, view);
      return { drawn: resolve(src, place), warnings };
    };

    const withoutSharp = () =>
      spies.push(
        spyOn(imageService, 'canResize').mockResolvedValue(false),
        spyOn(imageService, 'readUprightSize').mockResolvedValue(null),
        spyOn(imageService, 'cutOut').mockResolvedValue(null)
      );

    it('says when an image is not there, and draws the rest', async () => {
      spies.push(
        spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(null as never)
      );
      seed({ frames: [PAGE], upserts: [image('media://gone.png')] });
      const json = await call('render_canvas');
      imageOf(json);
      expect(warningsOf(json)[0]).toContain('media://gone.png');
      expect(warningsOf(json)[0]).toContain('grey box');
    });

    it('never fetches an external image', async () => {
      const fetched = spyOn(globalThis, 'fetch');
      spies.push(fetched);
      seed({ frames: [PAGE], upserts: [image('https://example.com/a.png')] });
      const json = await call('render_canvas');
      expect(warningsOf(json)[0]).toContain('does not fetch');
      expect(fetched).not.toHaveBeenCalled();
    });

    it('cannot be walked out of the project by a stored reference', async () => {
      const read = spyOn(FileStorageService.prototype, 'readProjectFile');
      spies.push(read);
      seed({ frames: [PAGE], upserts: [image('media://../../other/secret.png')] });
      const json = await call('render_canvas');
      imageOf(json);
      expect(read).not.toHaveBeenCalled();
      expect(warningsOf(json)[0]).toContain('grey box');
    });

    it('turns a failed read into a grey box, as a rejecting R2 read would be', async () => {
      const { drawn, warnings } = await load('media://a.png', {
        ...NO_MEDIA,
        read: () => Promise.reject(new Error('storage is down')),
      });
      expect(warnings[0]).toContain('could not be read');
      expect(drawn).toBeNull();
    });

    it('holds an inline image to the same size limit as a file', async () => {
      const png = await sharp({
        create: { width: 4, height: 4, channels: 3, background: '#ff0000' },
      })
        .png()
        .toBuffer();
      const big = Buffer.concat([png, Buffer.alloc(MAX_COPIED_IMAGE_BYTES)]);
      const src = `data:image/png;base64,${big.toString('base64')}`;
      const { drawn, warnings } = await load(src);
      expect(warnings[0]).toContain('An inline image is too large');
      expect(drawn).toBeNull();
    });

    it('turns a failed lookup into a grey box too', async () => {
      spies.push(
        spyOn(FileStorageService.prototype, 'listProjectFiles').mockRejectedValue(
          new Error('storage is down')
        )
      );
      seed({ frames: [PAGE], upserts: [image('media:img-1')] });
      const json = await call('render_canvas');
      imageOf(json);
      expect(warningsOf(json)[0]).toContain('could not be read');
    });

    it('says when an SVG cannot be read, rather than leaving a gap', async () => {
      spies.push(
        spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(
          Buffer.from('this is not xml') as never
        )
      );
      seed({ frames: [PAGE], background: '#ffffff', upserts: [image('media://a.svg')] });
      const json = await call('render_canvas', { maxSize: 400 });
      expect(warningsOf(json)[0]).toContain('grey box');
      expect(await pixelAt(imageOf(json), 25, 25)).toEqual([204, 204, 204]);
    });

    it('says the same of an inline SVG', async () => {
      seed({
        frames: [PAGE],
        upserts: [
          image(`data:image/svg+xml;base64,${Buffer.from('not xml').toString('base64')}`),
          { ...image('data:image/svg+xml,%3Csvg'), id: 'j' },
          { ...image('data:image/svg+xml,%E0%A4%A'), id: 'k' },
        ],
      });
      const warnings = warningsOf(await call('render_canvas'));
      expect(warnings).toHaveLength(3);
      for (const warning of warnings) expect(warning).toContain('grey box');
    });

    it('draws an inline SVG in either encoding', async () => {
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#ff0000"/></svg>';
      seed({
        frames: [PAGE],
        background: '#ffffff',
        upserts: [
          image(`data:image/svg+xml,${encodeURIComponent(svg)}`),
          {
            ...image(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`),
            id: 'j',
            x: 100,
          },
        ],
      });
      const json = await call('render_canvas', { maxSize: 400 });
      expect(warningsOf(json)).toEqual([]);
      expect(await pixelAt(imageOf(json), 25, 25)).toEqual([255, 0, 0]);
      expect(await pixelAt(imageOf(json), 125, 25)).toEqual([255, 0, 0]);
    });

    describe('with far more pixels than its file size suggests', () => {
      const side = Math.ceil(Math.sqrt(MAX_RENDER_IMAGE_PIXELS)) + 100;

      /** A flat image, so it is tiny on disk and huge once decoded. */
      const huge = () =>
        sharp({
          create: { width: side, height: side, channels: 3, background: '#ff0000' },
        })
          .png()
          .toBuffer();

      it('brings it down to size where sharp is available', async () => {
        spies.push(
          spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(
            (await huge()) as never
          )
        );
        seed({ frames: [PAGE], background: '#ffffff', upserts: [image('media://huge.png')] });
        const json = await call('render_canvas', { maxSize: 400 });
        expect(warningsOf(json)).toEqual([]);
        expect(await pixelAt(imageOf(json), 25, 25)).toEqual([255, 0, 0]);
      });

      it('leaves it out where sharp is not, without decoding it', async () => {
        withoutSharp();
        spies.push(
          spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(
            (await huge()) as never
          )
        );
        seed({ frames: [PAGE], background: '#ffffff', upserts: [image('media://huge.png')] });
        const json = await call('render_canvas', { maxSize: 400 });
        expect(warningsOf(json)[0]).toContain('too large');
        expect(await pixelAt(imageOf(json), 25, 25)).toEqual([204, 204, 204]);
      });

      it('does the same for an inline image', async () => {
        withoutSharp();
        const inline = `data:image/png;base64,${(await huge()).toString('base64')}`;
        seed({ frames: [PAGE], upserts: [image(inline)] });
        const warnings = warningsOf(await call('render_canvas'));
        expect(warnings[0]).toContain('An inline image is too large');
      });
    });

    it('says when a file only starts like an image', async () => {
      spies.push(
        spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(
          Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(20)]) as never
        )
      );
      seed({ frames: [PAGE], upserts: [image('media://broken.jpg')] });
      expect(warningsOf(await call('render_canvas'))[0]).toContain('grey box');
    });

    it('stops reading images once a render is full', async () => {
      const png = await sharp({
        create: { width: 4, height: 4, channels: 3, background: '#ff0000' },
      })
        .png()
        .toBuffer();
      const big = Buffer.concat([png, Buffer.alloc(MAX_RENDER_IMAGE_BYTES - png.length)]);
      const read = spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(
        big as never
      );
      spies.push(read);
      const count = 20;
      seed({
        frames: [PAGE],
        upserts: Array.from({ length: count }, (_, i) => ({
          ...image(`media://big${i}.png`),
          id: `i${i}`,
        })),
      });

      const warnings = warningsOf(await call('render_canvas'));

      // Two fit. What was already being read when the third did not is all that is left.
      expect(warnings).toHaveLength(count - 2);
      expect(read.mock.calls.length).toBeLessThan(count / 2);
    });

    it('does not read a file it can tell is too large', async () => {
      const read = spyOn(FileStorageService.prototype, 'readProjectFile');
      spies.push(
        read,
        spyOn(FileStorageService.prototype, 'listProjectFiles').mockResolvedValue([
          { filename: 'huge.png', size: MAX_COPIED_IMAGE_BYTES + 1 },
        ] as never)
      );
      seed({ frames: [PAGE], upserts: [image('media://huge.png')] });
      const warnings = warningsOf(await call('render_canvas'));
      expect(warnings[0]).toContain('too large');
      expect(read).not.toHaveBeenCalled();
    });

    it('still reads a file when storage cannot say how large it is', async () => {
      const png = await sharp({
        create: { width: 4, height: 4, channels: 3, background: '#ff0000' },
      })
        .png()
        .toBuffer();
      spies.push(
        spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(png as never),
        spyOn(FileStorageService.prototype, 'listProjectFiles').mockResolvedValue([] as never)
      );
      seed({ frames: [PAGE], background: '#ffffff', upserts: [image('media://a.png')] });
      const json = await call('render_canvas', { maxSize: 400 });
      expect(warningsOf(json)).toEqual([]);
      expect(await pixelAt(imageOf(json), 25, 25)).toEqual([255, 0, 0]);
    });

    it('does not count the line breaks of a wrapped inline image', async () => {
      withoutSharp();
      const png = await sharp({
        create: { width: 4, height: 4, channels: 3, background: '#ff0000' },
      })
        .png()
        .toBuffer();
      // Fits as bytes, and would not if its line breaks counted.
      const data = Buffer.concat([png, Buffer.alloc(MAX_RENDER_IMAGE_BYTES - png.length - 1000)]);
      const wrapped = data.toString('base64').replaceAll(/.{76}/g, '$&\n');
      const src = `data:image/png;base64,${wrapped}`;
      const { drawn, warnings } = await load(src);
      expect(warnings).toEqual([]);
      expect(drawn).not.toBeNull();
    });

    it('does not decode a picture inside an SVG, so its pixels need no counting', async () => {
      const side = Math.ceil(Math.sqrt(MAX_RENDER_IMAGE_PIXELS)) + 100;
      const huge = await sharp({
        create: { width: side, height: side, channels: 3, background: '#ff0000' },
      })
        .png()
        .toBuffer();
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><image width="10" height="10" href="data:image/png;base64,${huge.toString('base64')}"/></svg>`;
      spies.push(
        spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(
          Buffer.from(svg) as never
        )
      );
      seed({ frames: [PAGE], background: '#ffffff', upserts: [image('media://holds-a-png.svg')] });
      const json = await call('render_canvas', { maxSize: 400 });
      expect(warningsOf(json)).toEqual([]);
      expect(await pixelAt(imageOf(json), 25, 25)).toEqual([255, 255, 255]);
    });

    it('does not decode an inline image it can tell is too long', async () => {
      const decode = spyOn(Buffer, 'from');
      spies.push(decode);
      const src = `data:image/png;base64,${'A'.repeat((MAX_COPIED_IMAGE_BYTES * 4) / 3 + 8)}`;
      const { warnings } = await load(src);
      expect(warnings[0]).toContain('An inline image is too large');
      expect(decode).not.toHaveBeenCalled();
    });

    describe('with a GIF too big for the decoder, which would leave a gap', () => {
      let gif: Buffer;

      beforeAll(async () => {
        // One colour and no dithering: finding a palette for 16 million pixels takes a second.
        gif = await sharp({
          create: { width: 4000, height: 4000, channels: 3, background: '#ff0000' },
          limitInputPixels: false,
        })
          .gif({ colours: 2, effort: 1, dither: 0 })
          .toBuffer();
      });

      it('brings it down to size where sharp is available', async () => {
        spies.push(
          spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(gif as never)
        );
        seed({ frames: [PAGE], background: '#ffffff', upserts: [image('media://big.gif')] });
        const json = await call('render_canvas', { maxSize: 400 });
        expect(warningsOf(json)).toEqual([]);
        expect(await pixelAt(imageOf(json), 25, 25)).toEqual([255, 0, 0]);
      });

      it('shows a grey box where sharp is not', async () => {
        withoutSharp();
        spies.push(
          spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(gif as never)
        );
        seed({ frames: [PAGE], background: '#ffffff', upserts: [image('media://big.gif')] });
        const json = await call('render_canvas', { maxSize: 400 });
        expect(warningsOf(json)[0]).toContain('too large');
        expect(await pixelAt(imageOf(json), 25, 25)).toEqual([204, 204, 204]);
      });
    });

    it('reads only the images in the area it draws', async () => {
      const png = await sharp({
        create: { width: 4, height: 4, channels: 3, background: '#ff0000' },
      })
        .png()
        .toBuffer();
      const read = spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(
        png as never
      );
      spies.push(read);
      seed({
        frames: [PAGE],
        upserts: [image('media://here.png'), { ...image('media://there.png'), id: 'j', x: 1000 }],
      });
      const json = await call('render_canvas');
      expect(read.mock.calls.map((args) => args[2])).toEqual(['here.png']);
      expect(warningsOf(json)).toEqual(['image "j" is entirely outside Page.']);
    });

    it('does not let images it leaves out use up what a render can hold', async () => {
      const png = await sharp({
        create: { width: 4, height: 4, channels: 3, background: '#ff0000' },
      })
        .png()
        .toBuffer();
      const big = Buffer.concat([png, Buffer.alloc(MAX_RENDER_IMAGE_BYTES - png.length)]);
      spies.push(
        spyOn(FileStorageService.prototype, 'readProjectFile').mockImplementation((async (
          _u: string,
          _s: string,
          file: string
        ) => (file === 'wanted.png' ? png : big)) as never)
      );
      seed({
        frames: [PAGE],
        background: '#ffffff',
        upserts: [
          ...Array.from({ length: 4 }, (_, i) => ({
            ...image(`media://away${i}.png`),
            id: `away${i}`,
            x: 1000,
          })),
          { ...image('media://wanted.png'), id: 'wanted' },
        ],
      });
      const json = await call('render_canvas', { maxSize: 400 });
      expect(warningsOf(json).join(' ')).not.toContain('past what one render');
      expect(await pixelAt(imageOf(json), 25, 25)).toEqual([255, 0, 0]);
    });

    it('has nothing to say about text it does not draw', async () => {
      const lost = { text: '日本', fontFamily: 'Georgia', fontSize: 20 };
      const hidden = { ...LAYER, id: 'hidden', visible: false, order: 1 };
      seed({
        frames: [PAGE],
        layers: [LAYER, hidden],
        upserts: [
          text('hidden-layer', { ...lost, layerId: 'hidden' }),
          text('elsewhere', { ...lost, x: 1000 }),
        ],
      });
      expect(warningsOf(await call('render_canvas'))).toEqual([
        'text "elsewhere" is entirely outside Page.',
      ]);
    });

    describe('of a painted map, which can take 25 MB as a PNG', () => {
      const RED = { width: 4, height: 4, channels: 3, background: '#ff0000' } as const;

      /** Padded past the end of the picture, which decoders ignore. */
      const large = async (size = MAX_COPIED_IMAGE_BYTES) => {
        const png = await sharp({ create: RED }).png().toBuffer();
        return Buffer.concat([png, Buffer.alloc(size - png.length)]);
      };

      it('draws a smaller copy of the file', async () => {
        spies.push(
          spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(
            (await large()) as never
          )
        );
        seed({ frames: [PAGE], background: '#ffffff', upserts: [image('media://map.png')] });
        const json = await call('render_canvas', { maxSize: 400 });
        expect(warningsOf(json)).toEqual([]);
        expect(await pixelAt(imageOf(json), 25, 25)).toEqual([255, 0, 0]);
      });

      it('never gives the file itself to the rasteriser', async () => {
        const file = await large(MAX_RENDER_IMAGE_BYTES + 1);
        const { drawn } = await load('media://map.png', {
          ...NO_MEDIA,
          read: () => Promise.resolve(file),
        });
        expect(JSON.stringify(drawn).length).toBeLessThan(1000);
      });

      it('holds one such file at a time, with room for others in small servers', async () => {
        const file = await large(MAX_RENDER_IMAGE_BYTES + 1);
        const steps: string[] = [];
        const cutOut = imageService.cutOut.bind(imageService);
        spies.push(
          spyOn(imageService, 'cutOut').mockImplementation(async (...args) => {
            const copy = await cutOut(...args);
            steps.push('copied');
            return copy;
          })
        );
        const { warnings } = await loadCanvasImages(
          ['a', 'b', 'c'].map((name) => image(`media://${name}.png`)),
          {
            ...NO_MEDIA,
            sizeOf: () => Promise.resolve(file.length),
            read: (name) => {
              steps.push(name);
              return Promise.resolve(file);
            },
          },
          { region: PAGE, scale: 1 }
        );
        expect(warnings).toEqual([]);
        expect(steps).toEqual(['a.png', 'copied', 'b.png', 'copied', 'c.png', 'copied']);
      });

      it('leaves the file out on Workers, which has no room for it', async () => {
        withoutSharp();
        const read = mock(() => Promise.resolve(null));
        const { drawn, warnings } = await load('media://map.png', {
          ...NO_MEDIA,
          read,
          sizeOf: () => Promise.resolve(MAX_RENDER_IMAGE_BYTES + 1),
        });
        expect(warnings[0]).toContain('too large');
        expect(drawn).toBeNull();
        expect(read).not.toHaveBeenCalled();
      });

      it('leaves out an SVG of that size, which cannot be copied', async () => {
        const { warnings } = await load('media://map.svg', {
          ...NO_MEDIA,
          read: () => Promise.resolve(Buffer.alloc(MAX_RENDER_IMAGE_BYTES + 1, ' ')),
        });
        expect(warnings[0]).toContain('too large');
      });
    });

    it('says when an image is too large to hold', async () => {
      spies.push(
        spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(
          Buffer.alloc(MAX_COPIED_IMAGE_BYTES + 1) as never
        )
      );
      seed({ frames: [PAGE], upserts: [image('media://huge.png')] });
      expect(warningsOf(await call('render_canvas'))[0]).toContain('too large');
    });

    it('stops holding images when one render has had enough', async () => {
      expect(MAX_RENDER_TOTAL_IMAGE_BYTES).toBeGreaterThan(MAX_RENDER_IMAGE_BYTES);
      const png = await sharp({
        create: { width: 4, height: 4, channels: 3, background: '#ff0000' },
      })
        .png()
        .toBuffer();
      // Padded past the PNG's end, which decoders ignore.
      const big = Buffer.concat([png, Buffer.alloc(MAX_RENDER_IMAGE_BYTES - png.length)]);
      spies.push(
        spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(big as never)
      );
      seed({
        frames: [PAGE],
        upserts: Array.from({ length: 4 }, (_, i) => ({
          ...image(`media://big${i}.png`),
          id: `i${i}`,
        })),
      });
      expect(warningsOf(await call('render_canvas')).join(' ')).toContain('past what one render');
    });

    it('says when an inline image cannot be drawn', async () => {
      seed({ frames: [PAGE], upserts: [image('data:image/webp;base64,AAAA')] });
      expect(warningsOf(await call('render_canvas'))[0]).toContain('inline');
    });

    it('draws an inline image it can read', async () => {
      const red = await sharp({
        create: { width: 4, height: 4, channels: 3, background: '#ff0000' },
      })
        .png()
        .toBuffer();
      seed({
        frames: [PAGE],
        background: '#ffffff',
        upserts: [image(`data:image/png;base64,${red.toString('base64')}`)],
      });
      const json = await call('render_canvas', { maxSize: 400 });
      expect(warningsOf(json)).toEqual([]);
      expect(await pixelAt(imageOf(json), 25, 25)).toEqual([255, 0, 0]);
    });

    it('says when an image file is a format it cannot read', async () => {
      spies.push(
        spyOn(FileStorageService.prototype, 'readProjectFile').mockResolvedValue(
          Buffer.from('not an image at all') as never
        )
      );
      seed({ frames: [PAGE], upserts: [image('media://odd.png')] });
      expect(warningsOf(await call('render_canvas'))[0]).toContain('cannot be drawn');
    });

    it('names the font it used from further down a stack', async () => {
      seed({
        frames: [PAGE],
        upserts: [text('t', { fontFamily: 'Missing Font, Lato', fontSize: 20 })],
      });
      const warnings = warningsOf(await call('render_canvas'));
      expect(warnings[0]).toContain('"Missing Font, Lato"');
      expect(warnings[0]).toContain('uses Lato');
    });

    it('names a font that is not one of ours, and what it used', async () => {
      seed({ frames: [PAGE], upserts: [text('t', { fontFamily: 'Georgia', fontSize: 20 })] });
      const warnings = warningsOf(await call('render_canvas'));
      expect(warnings[0]).toContain('"Georgia"');
      expect(warnings[0]).toContain('Source Serif 4');
    });

    it('says when text has characters the fonts lack', async () => {
      seed({ frames: [PAGE], upserts: [text('t', { text: '日本', name: 'Title', fontSize: 20 })] });
      const warnings = warningsOf(await call('render_canvas'));
      expect(warnings[0]).toContain('"Title"');
      expect(warnings[0]).toContain('日');
    });

    it('catches text running off the page', async () => {
      seed({
        frames: [PAGE],
        upserts: [text('t', { name: 'Title', text: 'A title far too long for this page' })],
      });
      expect(warningsOf(await call('render_canvas'))[0]).toBe(
        'text "Title" runs past the right of Page.'
      );
    });
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['a document', { elementId: 'doc' }, 'not CANVAS'],
    ['an unknown element', { elementId: 'nope' }, 'not found'],
    ['no element', { elementId: ' ' }, 'elementId is required'],
    ['an unknown frame', { frameId: 'nope' }, 'no such frame'],
    ['a bad size', { maxSize: 1 }, 'maxSize'],
  ])('refuses %s', async (_name, args, message) => {
    seed({ frames: [PAGE] });
    const json = await call('render_canvas', args);
    expect(json.result?.isError).toBe(true);
    expect(json.result?.content?.[0]?.text).toContain(message);
  });

  describe('how often it draws', () => {
    const nodeEnv = process.env['NODE_ENV'];

    afterEach(() => {
      process.env['NODE_ENV'] = nodeEnv;
    });

    it('refuses an account past its limit, and saving counts too', async () => {
      seed({ frames: [PAGE] });
      process.env['NODE_ENV'] = 'production';
      // One at a time, so that it is the limit per minute they meet.
      const renders = await mapWithConcurrency(
        Array.from({ length: MAX_RENDERS_PER_MINUTE }),
        1,
        () => call('render_canvas', { maxSize: 64 })
      );
      for (const json of renders) expect(json.result?.isError).toBeUndefined();

      const refused = await call('render_canvas', { maxSize: 64 });
      expect(refused.result?.isError).toBe(true);
      expect(refused.result?.content?.[0]?.text).toContain('Too many renders');

      stubProject();
      const notSaved = await call('save_canvas_image', { maxSize: 64 }, WRITE);
      expect(notSaved.result?.content?.[0]?.text).toContain('Too many renders');
    });

    it("runs only a few of an account's renders at once", async () => {
      account = 'burst';
      seed({ frames: [PAGE] });
      process.env['NODE_ENV'] = 'production';

      const results = await Promise.all(
        Array.from({ length: MAX_RENDERS_IN_PROGRESS + 3 }, () =>
          call('render_canvas', { maxSize: 64 })
        )
      );

      const refused = results.filter((json) => json.result?.isError);
      expect(refused).toHaveLength(3);
      expect(refused[0]?.result?.content?.[0]?.text).toContain('at once');

      // Their places are free again once they have finished.
      const later = await call('render_canvas', { maxSize: 64 });
      expect(later.result?.isError).toBeUndefined();
    });

    it('gives a place back when a render fails', async () => {
      process.env['NODE_ENV'] = 'production';
      const ctx = { userId: 'failing' } as never;
      await Promise.all(
        Array.from({ length: MAX_RENDERS_IN_PROGRESS }, () =>
          withRenderPlace(ctx, () => Promise.reject(new Error('no'))).catch(() => null)
        )
      );
      expect(await withRenderPlace(ctx, () => Promise.resolve('ran'))).toBe('ran');
    });

    it('takes back a place from a render that never finishes', async () => {
      process.env['NODE_ENV'] = 'production';
      const ctx = { userId: 'stalled' } as never;
      const never = new Promise<string>(() => undefined);
      for (let i = 0; i < MAX_RENDERS_IN_PROGRESS; i++) void withRenderPlace(ctx, () => never);
      expect(await withRenderPlace(ctx, () => Promise.resolve('ran'))).toBeNull();

      const later = Date.now() + RENDER_PLACE_LIFETIME_MS + 1;
      spies.push(spyOn(Date, 'now').mockReturnValue(later));
      expect(await withRenderPlace(ctx, () => Promise.resolve('ran'))).toBe('ran');
    });

    it('limits renders across accounts as well', async () => {
      process.env['NODE_ENV'] = 'production';
      const releases: Array<() => void> = [];
      const held = Array.from({ length: MAX_RENDERS_IN_PROGRESS_ON_SERVER }, (_, i) =>
        withRenderPlace(
          { userId: `busy-${i}` } as never,
          () => new Promise<void>((resolve) => releases.push(resolve))
        )
      );
      try {
        const other = { userId: 'one-more' } as never;
        expect(await withRenderPlace(other, () => Promise.resolve('ran'))).toBeNull();
      } finally {
        for (const release of releases) release();
        await Promise.all(held);
      }
      const other = { userId: 'one-more' } as never;
      expect(await withRenderPlace(other, () => Promise.resolve('ran'))).toBe('ran');
    });

    it('refuses a save while the account holds all its places', async () => {
      account = 'burst-save';
      seed({ frames: [PAGE] });
      stubProject();
      process.env['NODE_ENV'] = 'production';
      const releases: Array<() => void> = [];
      const held = Array.from({ length: MAX_RENDERS_IN_PROGRESS }, () =>
        withRenderPlace(
          { userId: account } as never,
          () => new Promise<void>((resolve) => releases.push(resolve))
        )
      );
      try {
        const saved = await call('save_canvas_image', { maxSize: 64 }, WRITE);
        expect(saved.result?.isError).toBe(true);
        expect(saved.result?.content?.[0]?.text).toContain('at once');
      } finally {
        for (const release of releases) release();
        await Promise.all(held);
      }
    });

    it('does not count while limits are off, as they are for tests', async () => {
      seed({ frames: [PAGE] });
      const results = await Promise.all(
        Array.from({ length: MAX_RENDERS_PER_MINUTE + 1 }, () =>
          call('render_canvas', { maxSize: 64 })
        )
      );
      for (const json of results) expect(json.result?.isError).toBeUndefined();
    });
  });

  it('says when a canvas has nothing to show', async () => {
    seed();
    const json = await call('render_canvas');
    expect(json.result?.content?.[0]?.text).toContain('nothing to show');
  });

  it('says so when this runtime cannot render', async () => {
    seed({ frames: [PAGE] });
    registerCanvasRenderAssets(null as never);
    try {
      const json = await call('render_canvas');
      expect(json.result?.content?.[0]?.text).toContain('not available');
    } finally {
      registerCanvasRenderAssets(fileCanvasRenderAssets);
    }
  });

  it('frees what it takes from the rasteriser', async () => {
    const realRender = Resvg.prototype.render;
    const renderedFree = mock();
    const treeFree = spyOn(Resvg.prototype, 'free');
    spies.push(
      treeFree,
      spyOn(Resvg.prototype, 'render').mockImplementation(function (this: Resvg) {
        const rendered = realRender.call(this);
        const free = rendered.free.bind(rendered);
        rendered.free = () => {
          renderedFree();
          free();
        };
        return rendered;
      })
    );
    seed({ frames: [PAGE] });

    imageOf(await call('render_canvas', { maxSize: 64 }));

    expect(renderedFree).toHaveBeenCalledTimes(1);
    expect(treeFree).toHaveBeenCalledTimes(1);
  });

  it('tells what went wrong in a crash, after which nothing can be freed', async () => {
    const fail = (message: string) => () => {
      throw new Error(message);
    };
    spies.push(
      spyOn(Resvg.prototype, 'render').mockImplementation(fail('unreachable')),
      spyOn(Resvg.prototype, 'free').mockImplementation(fail('recursive use of an object'))
    );
    seed({ frames: [PAGE] });
    const json = await call('render_canvas');
    expect(json.result?.isError).toBe(true);
    expect(json.result?.content?.[0]?.text).toContain('unreachable');
  });

  it('frees its memory: many renders do not grow without bound', async () => {
    seed({ frames: [PAGE], upserts: [text('t', { fontSize: 20 })] });
    // One at a time: each has to be freed before the next, not all held at once.
    const results = await mapWithConcurrency(Array.from({ length: 25 }), 1, () =>
      call('render_canvas', { maxSize: 200 })
    );
    for (const json of results) expect(json.result?.isError).toBeUndefined();
  });
});

describe('a canvas tab of a worldbuilding element', () => {
  function seedTab() {
    const doc = new Y.Doc();
    doc
      .getArray('elements')
      .insert(0, [{ id: 'town', name: 'Town', type: 'WORLDBUILDING', level: 0, order: 0 }]);
    writeCanvasEdit(Y, doc, tabCanvasId('town', 'plan'), {
      layers: [LAYER],
      frames: [PAGE],
      background: '#00ff00',
    });
    const town = new Y.Doc();
    town.getMap('schema').set('snapshot', {
      id: 'place',
      tabs: [{ key: 'plan', label: 'Plan', type: 'canvas', fields: [] }],
    });
    spies.push(
      spyOn(yjsService, 'getDocument').mockImplementation(((docId: string) =>
        Promise.resolve({ doc: docId === 'alice:novel:town/' ? town : doc })) as never)
    );
  }
  const target = { elementId: 'town', tabKey: 'plan' };

  it('is drawn by render_canvas', async () => {
    seedTab();
    const json = await call('render_canvas', { ...target, maxSize: 64 });
    expect(json.result?.structuredContent).toMatchObject({ ...target, elementName: 'Town' });
    const { channels } = await sharp(imageOf(json)).stats();
    expect(channels.slice(0, 3).map((c) => c.mean)).toEqual([0, 255, 0]);
  });

  it('is kept by save_canvas_image', async () => {
    stubProject();
    spies.push(
      spyOn(quotaService, 'assertCanStore').mockResolvedValue(1234),
      spyOn(FileStorageService.prototype, 'createProjectFile').mockResolvedValue(true as never)
    );
    seedTab();
    const json = await call('save_canvas_image', { ...target, maxSize: 64 }, WRITE);
    expect(json.result?.structuredContent).toMatchObject({
      ...target,
      mediaUrl: expect.stringMatching(/^media:\/\//),
    });
  });
});

describe('save_canvas_image', () => {
  it('stores the image as media, for use elsewhere', async () => {
    stubProject();
    spies.push(spyOn(quotaService, 'assertCanStore').mockResolvedValue(1234));
    const credit = spyOn(quotaService, 'recordDeletion').mockResolvedValue(undefined);
    spies.push(credit);
    const save = spyOn(FileStorageService.prototype, 'createProjectFile').mockResolvedValue(
      true as never
    );
    spies.push(save);
    seed({ frames: [PAGE], background: '#ff0000' });

    const json = await call('save_canvas_image', { maxSize: 200 }, WRITE);

    const mediaUrl = json.result?.structuredContent?.mediaUrl as string;
    expect(mediaUrl).toMatch(/^media:\/\/img-[\w-]+\.png$/);
    const [, , file, bytes] = save.mock.calls[0] as unknown as [string, string, string, Uint8Array];
    expect(file).toBe(mediaUrl.substring('media://'.length));
    expect(await pixelAt(Buffer.from(bytes), 10, 10)).toEqual([255, 0, 0]);
    expect(json.result?.content?.some((c) => c.type === 'image')).toBe(false);
    expect(credit).not.toHaveBeenCalled();
  });

  it('gives back what it counted when the file cannot be stored', async () => {
    stubProject();
    spies.push(spyOn(quotaService, 'assertCanStore').mockResolvedValue(1234));
    const credit = spyOn(quotaService, 'recordDeletion').mockResolvedValue(undefined);
    spies.push(credit);
    spies.push(
      spyOn(FileStorageService.prototype, 'createProjectFile').mockRejectedValue(
        new Error('disk full')
      )
    );
    seed({ frames: [PAGE] });

    const json = await call('save_canvas_image', {}, WRITE);

    expect(json.result?.isError).toBe(true);
    expect(json.result?.content?.[0]?.text).toContain('disk full');
    expect(credit).toHaveBeenCalledTimes(1);
    expect(credit.mock.calls[0]?.slice(1)).toEqual(['owner', 1234]);
  });

  it('gives back what it counted when the name turns out to be taken', async () => {
    stubProject();
    spies.push(spyOn(quotaService, 'assertCanStore').mockResolvedValue(1234));
    const credit = spyOn(quotaService, 'recordDeletion').mockResolvedValue(undefined);
    spies.push(
      credit,
      spyOn(FileStorageService.prototype, 'createProjectFile').mockResolvedValue(false as never)
    );
    seed({ frames: [PAGE] });

    const json = await call('save_canvas_image', {}, WRITE);

    expect(json.result?.isError).toBe(true);
    expect(credit.mock.calls[0]?.slice(1)).toEqual(['owner', 1234]);
  });

  it('stores nothing for a project that no longer exists', async () => {
    spies.push(spyOn(projectService, 'findById').mockResolvedValue(undefined as never));
    const charge = spyOn(quotaService, 'assertCanStore');
    const save = spyOn(FileStorageService.prototype, 'createProjectFile');
    spies.push(charge, save);
    seed({ frames: [PAGE] });

    const json = await call('save_canvas_image', {}, WRITE);

    expect(json.result?.isError).toBe(true);
    expect(json.result?.content?.[0]?.text).toContain('no longer exists');
    expect(charge).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('charges sync capacity, and stores nothing when it is full', async () => {
    stubProject();
    spies.push(
      spyOn(quotaService, 'assertCanStore').mockRejectedValue(
        new QuotaExceededError({ usedBytes: 9, quotaBytes: 9, reason: 'media_upload' })
      )
    );
    const save = spyOn(FileStorageService.prototype, 'createProjectFile');
    spies.push(save);
    seed({ frames: [PAGE] });

    const json = await call('save_canvas_image', {}, WRITE);

    expect(json.result?.isError).toBe(true);
    expect(json.result?.content?.[0]?.text).toContain('sync capacity');
    expect(save).not.toHaveBeenCalled();
  });

  it('refuses without an element, or for a read-only grant', async () => {
    seed({ frames: [PAGE] });
    const noElement = await call('save_canvas_image', { elementId: '' }, WRITE);
    expect(noElement.result?.content?.[0]?.text).toContain('elementId is required');
    const readOnly = await call('save_canvas_image', {}, READ);
    expect(JSON.stringify(readOnly)).toContain('ermission');
  });

  it('passes on what a render refuses', async () => {
    stubProject();
    seed({ frames: [PAGE] });
    const json = await call('save_canvas_image', { frameId: 'nope' }, WRITE);
    expect(json.result?.content?.[0]?.text).toContain('no such frame');
  });
});

describe('the bundled fonts', () => {
  const pack = new Uint8Array(
    readFileSync(join(import.meta.dir, '../assets/canvas-fonts.pack.bin'))
  );
  const { entries, faces } = readFontPack(pack);
  const faceBytes = (index: number) =>
    faces.subarray(entries[index].offset, entries[index].offset + entries[index].length);

  it('has all four faces of every font the tools name', () => {
    for (const family of CANVAS_BUNDLED_FONTS) {
      const own = entries.filter((e) => e.family === family);
      expect(own.map((e) => `${e.bold}/${e.italic}`).sort()).toEqual([
        'false/false',
        'false/true',
        'true/false',
        'true/true',
      ]);
    }
  });

  it('holds exactly the files the frontend pins, so both sides draw the same', () => {
    const digests = JSON.parse(
      readFileSync(join(import.meta.dir, '../../frontend/scripts/font-digests.json'), 'utf8')
    ) as Record<string, string>;
    entries.forEach((entry, index) => {
      const family = entry.family.toLowerCase().replaceAll(' ', '-');
      const face = `${entry.bold ? 700 : 400}-${entry.italic ? 'italic' : 'normal'}`;
      const digest = createHash('sha256').update(faceBytes(index)).digest('hex');
      expect(digest).toBe(digests[`${family}-latin-${face}.ttf`]);
    });
  });

  it('reads metrics that make sense', () => {
    entries.forEach((entry, index) => {
      const metrics = parseFontMetrics(faceBytes(index));
      expect(metrics.family, entry.family).toStartWith(entry.family);
      expect(metrics.unitsPerEm).toBeGreaterThan(0);
      expect(metrics.ascent).toBeGreaterThan(0);
      expect(metrics.descent).toBeGreaterThan(0);
      expect(metrics.hasGlyph('A'.codePointAt(0) as number)).toBe(true);
      expect(metrics.hasGlyph(0x65e5)).toBe(false); // 日
      expect(metrics.advance('M'.codePointAt(0) as number)).toBeGreaterThan(
        metrics.advance('i'.codePointAt(0) as number) - 1
      );
    });
  });

  it('reads the name a font goes by, whatever it is sold as', () => {
    const index = entries.findIndex((e) => e.family === 'Source Sans 3' && !e.bold && !e.italic);
    expect(readFontFamily(faceBytes(index))).toBe('Source Sans 3 ExtraLight');
  });

  it('measures text close to the sum of its letters, scaled to the size', () => {
    const fonts = new CanvasFontSet(entries, faces);
    const font = { family: 'Lato', size: 100, bold: false, italic: false };
    const whole = fonts.measure('Hello', font).width;
    const parts = [...'Hello'].reduce((sum, c) => sum + fonts.measure(c, font).width, 0);
    expect(whole).toBeCloseTo(parts);
    expect(whole).toBeGreaterThan(150);
    expect(whole).toBeLessThan(350);
    const measured = fonts.measure('x', font);
    expect(measured.ascent).toBeGreaterThan(measured.descent);
  });

  it.each([
    ['a soft hyphen', 'un\u00ADbe', 'unbe'],
    ['a zero-width space', 'north\u200Bwest', 'northwest'],
    ['a tab', 'one\ttwo', 'one two'],
    ['a character that XML does not allow', 'one\u0002two', 'one two'],
    ['an accent of its own', 'e\u0301tude', '\u00E9tude'],
  ])('measures %s as it is drawn', (_, text, drawn) => {
    const fonts = new CanvasFontSet(entries, faces);
    for (const family of CANVAS_BUNDLED_FONTS) {
      const font = { family, size: 100, bold: false, italic: false };
      expect(fonts.measure(text, font).width).toBe(fonts.measure(drawn, font).width);
      expect(fonts.missingCharacters(text, font)).toEqual([]);
    }
  });

  it.each([
    ['Lato', 'Lato'],
    ['lato', 'Lato'],
    ['"EB Garamond", serif', 'EB Garamond'],
    ['Garamond', 'EB Garamond'],
    ['Georgia', 'Source Serif 4'],
    ['Times New Roman', 'Source Serif 4'],
    ['serif', 'Source Serif 4'],
    ['Arial', 'Source Sans 3'],
    ['sans-serif', 'Source Sans 3'],
    ['Courier New', 'Courier Prime'],
    ['Fira Code', 'Source Code Pro'],
    ['monospace', 'Source Code Pro'],
    ['Comic Sans MS', 'Source Sans 3'],
    ['Nonesuch', 'Source Sans 3'],
    ['', 'Source Sans 3'],
    ['Missing Font, Lato', 'Lato'],
    ['Georgia, "EB Garamond", serif', 'EB Garamond'],
    ['Nonesuch, serif', 'Source Serif 4'],
    ['serif, EB Garamond', 'Source Serif 4'],
    ['sans-serif, Lato', 'Source Sans 3'],
    ['Georgia, monospace, Lato', 'Source Serif 4'],
    ['Nonesuch, monospace, Lato', 'Source Code Pro'],
    ['Arial, EB Garamond', 'EB Garamond'],
    ['"serif", Lato', 'Lato'],
    ["'Nonesuch', monospace", 'Source Code Pro'],
  ])('draws %s in %s', (requested, expected) => {
    expect(new CanvasFontSet(entries, faces).familyFor(requested)).toBe(expected);
  });

  it('fails plainly for a face the pack does not have', () => {
    const fonts = new CanvasFontSet(
      entries.filter((e) => !(e.family === 'Lato' && e.bold)),
      faces
    );
    expect(() =>
      fonts.measure('x', { family: 'Lato', size: 10, bold: true, italic: false })
    ).toThrow('No font face');
  });
});

describe('reading fonts', () => {
  /** The smallest font with a format 12 cmap, to cover the other lookup. */
  function fontWithFormat12(): Uint8Array {
    const pack = new Uint8Array(
      readFileSync(join(import.meta.dir, '../assets/canvas-fonts.pack.bin'))
    );
    const { entries, faces } = readFontPack(pack);
    const bytes = faces.slice(entries[0].offset, entries[0].offset + entries[0].length);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tableCount = view.getUint16(4);
    for (let i = 0; i < tableCount; i++) {
      const entry = 12 + i * 16;
      if (String.fromCodePoint(view.getUint8(entry)) !== 'c') continue;
      if (String.fromCodePoint(view.getUint8(entry + 1)) !== 'm') continue;
      // Rewrite the cmap in place: one encoding, one format 12 group, A to C.
      const cmap = view.getUint32(entry + 8);
      view.setUint16(cmap + 2, 1);
      view.setUint32(cmap + 8, 12);
      const table = cmap + 12;
      view.setUint16(table, 12);
      view.setUint32(table + 12, 1);
      view.setUint32(table + 16, 0x41);
      view.setUint32(table + 20, 0x43);
      view.setUint32(table + 24, 5);
    }
    return bytes;
  }

  it('reads a format 12 character map', () => {
    const metrics = parseFontMetrics(fontWithFormat12());
    expect(metrics.hasGlyph(0x42)).toBe(true);
    expect(metrics.hasGlyph(0x44)).toBe(false);
  });

  it('refuses a font without the tables it needs', () => {
    const bytes = new Uint8Array(12);
    expect(() => parseFontMetrics(bytes)).toThrow('no cmap table');
  });
});
