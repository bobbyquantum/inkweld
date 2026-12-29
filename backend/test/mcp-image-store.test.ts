/**
 * Where `apply_image` puts a picture. Open apps know a picture by its file
 * name without the ending, so each one needs a name of its own; and what an
 * assistant sends as text can be anything.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import * as Y from 'yjs';
import '../src/mcp';
import { handleMcpRequest } from '../src/mcp/mcp.handler';
import { MCP_PROTOCOL_VERSION, META_KEYS } from '../src/mcp/mcp.types';
import { FileStorageService } from '../src/services/file-storage.service';
import { projectService } from '../src/services/project.service';
import { yjsService } from '../src/services/yjs.service';

/** A PNG of one pixel; what stands between header and end makes it another picture. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
const JPEG = Buffer.from([
  0xff,
  0xd8,
  0xff,
  0xe0,
  0,
  16,
  ...Buffer.from('JFIF\0-----'),
  0xff,
  0xd9,
]);
const riff = (body: string, length = body.length + 4) => {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(length);
  return Buffer.concat([Buffer.from('RIFF'), size, Buffer.from(`WEBP${body}`)]);
};

const grants = [
  {
    projectId: 'id-novel',
    username: 'alice',
    slug: 'novel',
    role: 'editor',
    permissions: ['write:worldbuilding'],
  },
];

async function applyImage(args: Record<string, unknown>) {
  const mcpContext = { type: 'oauth', userId: 'u', username: 'alice', grants };
  const body = {
    jsonrpc: '2.0',
    method: 'tools/call',
    id: 1,
    params: {
      name: 'apply_image',
      arguments: { project: 'alice/novel', ...args },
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
  const { result } = (await res.json()) as {
    result: {
      isError?: boolean;
      content: { type: string; text: string }[];
      structuredContent?: { filename: string };
    };
  };
  return {
    isError: result.isError ?? false,
    text: result.content[0].text,
    filename: result.structuredContent?.filename ?? '',
  };
}

const upload = (image: Buffer, target: Record<string, unknown> = {}) =>
  applyImage({ source: 'upload', base64Data: image.toString('base64'), ...target });
const forElara = { target: 'elementImage', elementId: 'elara' };

describe('MCP apply_image files', () => {
  const spies: Array<{ mockRestore: () => void }> = [];
  let files: Map<string, Buffer>;
  let docs: Map<string, Y.Doc>;
  const docFor = (id: string) => {
    const doc = docs.get(id) ?? new Y.Doc();
    docs.set(id, doc);
    return doc;
  };
  const imageOf = (id: string) => docs.get(`alice:novel:${id}/`)?.getMap('identity').get('image');

  beforeEach(() => {
    files = new Map([
      ['img-portrait.webp', Buffer.from('a portrait')],
      ['notes.pdf', Buffer.from('%PDF')],
    ]);
    docs = new Map();
    docFor('alice:novel:elements/')
      .getArray('elements')
      .push([
        { id: 'elara', name: 'Elara', type: 'WORLDBUILDING', parentId: null, level: 0 },
        { id: 'one', name: 'Chapter 1', type: 'ITEM', parentId: null, level: 0 },
      ]);
    spies.push(
      spyOn(yjsService, 'getDocument').mockImplementation(((id: string) =>
        Promise.resolve({ doc: docFor(id) })) as never),
      spyOn(projectService, 'findById').mockResolvedValue(null as never),
      spyOn(FileStorageService.prototype, 'projectFileExists').mockImplementation(
        async (_username, _slug, name) => files.has(name)
      ),
      spyOn(FileStorageService.prototype, 'readProjectFile').mockImplementation(
        async (_username, _slug, name) => files.get(name) ?? null
      ),
      spyOn(FileStorageService.prototype, 'saveProjectFile').mockImplementation(
        async (_username, _slug, name, data) => {
          files.set(name, Buffer.from(data as Uint8Array));
        }
      )
    );
  });

  afterEach(() => {
    spies.splice(0).forEach((s) => s.mockRestore());
  });

  it('gives every new image of an element a name of its own', async () => {
    const png = await upload(PNG, forElara);
    const jpeg = await upload(JPEG, forElara);

    expect(png.filename).toMatch(/^element-elara-[\da-f]{32}\.png$/);
    expect(jpeg.filename).toMatch(/^element-elara-[\da-f]{32}\.jpg$/);
    expect(jpeg.filename.slice(0, -4)).not.toBe(png.filename.slice(0, -4));
    expect(files.get(png.filename)).toEqual(PNG);
    expect(imageOf('elara')).toBe(`media://${jpeg.filename}`);

    expect((await upload(PNG, forElara)).filename).toBe(png.filename);
    expect(imageOf('elara')).toBe(`media://${png.filename}`);
  });

  it('keeps every one of several images that are sent at once', async () => {
    const icons = Array.from({ length: 6 }, (_, i) =>
      Buffer.concat([PNG.subarray(0, 40), Buffer.from([i]), PNG.subarray(40)])
    );

    const answers = await Promise.all(icons.map((icon) => upload(icon)));

    expect(answers.map(({ filename }) => files.get(filename))).toEqual(icons);
  });

  it('uses an image that the project has as it is', async () => {
    const before = [...files.keys()];

    await applyImage({ source: 'media', mediaUrl: 'media://img-portrait.webp', ...forElara });

    expect(imageOf('elara')).toBe('media://img-portrait.webp');
    expect([...files.keys()]).toEqual(before);
  });

  it.each([
    [riff('VP8 ...'), 'webp'],
    [Buffer.from('GIF89a------'), 'gif'],
  ])('takes the type from the bytes (%#)', async (image, extension) => {
    const base64Data = `data:image/png;base64,${image.toString('base64')}`;

    const { filename } = await applyImage({ source: 'upload', base64Data });

    expect(filename).toEndWith(`.${extension}`);
  });

  it.each([
    ['a description', Buffer.from('A portrait of Elara at the window')],
    ['an address', 'https://example.com/elara.png'],
    ['an SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['the first part of a PNG', PNG.subarray(0, 50)],
    ['the first part of a JPEG', JPEG.subarray(0, 14)],
    ['the first part of a WebP', riff('VP8 ...', 4000)],
    ['nothing after the comma', 'data:image/png;base64,'],
  ])('refuses %s', async (_what, data) => {
    const before = [...files.keys()];
    const base64Data = typeof data === 'string' ? data : data.toString('base64');

    const { isError, text } = await applyImage({ source: 'upload', base64Data, ...forElara });

    expect(isError).toBe(true);
    expect(text).toStartWith('Error: nothing was done. base64Data must be all of a PNG, JPEG');
    expect([...files.keys()]).toEqual(before);
    expect(imageOf('elara')).toBeUndefined();
  });

  it.each([
    ['elementImage', 'notes.pdf is not an image.'],
    ['projectCover', 'notes.pdf is not an image.'],
  ])('refuses another file of the project for %s', async (target, reason) => {
    const { isError, text } = await applyImage({
      source: 'media',
      mediaUrl: 'media://notes.pdf',
      target,
      elementId: 'elara',
    });

    expect(isError).toBe(true);
    expect(text).toContain(reason);
  });

  it.each([
    ['mira', 'There is no element "mira" in this project.'],
    ['one', 'Element "one" is type "ITEM", and only WORLDBUILDING elements have an image.'],
  ])('refuses the element "%s", which can have no image', async (elementId, reason) => {
    const before = [...files.keys()];

    const { isError, text } = await upload(PNG, { target: 'elementImage', elementId });

    expect(isError).toBe(true);
    expect(text).toContain(reason);
    expect([...files.keys()]).toEqual(before);
  });
});
