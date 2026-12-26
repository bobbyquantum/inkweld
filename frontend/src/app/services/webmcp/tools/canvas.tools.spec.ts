import { Injector } from '@angular/core';
import {
  applyCanvasEdit,
  type CanvasContents,
  type CanvasEdit,
  emptyCanvasContents,
} from '@inkweld/canvas';
import { ElementType } from '@inkweld/index';
import { CanvasRasterizerService } from '@services/canvas/canvas-rasterizer.service';
import { YDocAccessService } from '@services/cloud-sync/ydoc-access.service';
import { SetupService } from '@services/core/setup.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { CoverSourceService } from '@services/project/cover-source.service';
import { ElementTreeService } from '@services/project/element-tree.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { RelationshipService } from '@services/relationship/relationship.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';
import * as Y from 'yjs';

import {
  callTool,
  createProjectStateFake,
  element,
} from '../../../../testing/webmcp-testing';
import { canvasTools } from './canvas.tools';
import { ProjectToolContext } from './project-context';
import {
  toModelContextTool,
  type ToolResult,
  type WebMcpToolDefinition,
} from './tool';

const LAYER = {
  id: 'l1',
  name: 'Layer 1',
  visible: true,
  locked: false,
  opacity: 1,
  order: 0,
};

describe('canvas tools', () => {
  let tools: WebMcpToolDefinition[];
  let state: ReturnType<typeof createProjectStateFake> & {
    getCanvasContents: ReturnType<typeof vi.fn>;
    applyCanvasEdit: ReturnType<typeof vi.fn>;
  };
  let canvases: Map<string, CanvasContents>;
  let relationships: {
    getTypeById: ReturnType<typeof vi.fn>;
    addRawType: ReturnType<typeof vi.fn>;
    addRelationship: ReturnType<typeof vi.fn>;
    removeRelationships: ReturnType<typeof vi.fn>;
  };
  let coverSource: { notifyCanvasChanged: ReturnType<typeof vi.fn> };
  let rasterizer: {
    renderRegion: Mock<CanvasRasterizerService['renderRegion']>;
  };
  let hasMedia: ReturnType<typeof vi.fn>;
  let fetchMissingMedia: ReturnType<typeof vi.fn>;
  let mode: string;

  beforeEach(() => {
    canvases = new Map();
    hasMedia = vi.fn().mockResolvedValue(false);
    fetchMissingMedia = vi.fn().mockResolvedValue(false);
    mode = 'server';
    state = Object.assign(
      createProjectStateFake([
        element('map', 'World Map', ElementType.Canvas),
        element('ch1', 'Chapter One', ElementType.Item),
        element('town', 'Town', ElementType.Worldbuilding),
      ]),
      {
        getCanvasContents: vi.fn((id: string) => canvases.get(id) ?? null),
        applyCanvasEdit: vi.fn((id: string, edit: CanvasEdit) => {
          canvases.set(
            id,
            applyCanvasEdit(canvases.get(id) ?? emptyCanvasContents(), edit)
          );
        }),
      }
    );
    relationships = {
      getTypeById: vi.fn(() => ({ id: 'canvas-pin' })),
      addRawType: vi.fn(),
      addRelationship: vi.fn(
        (_source: string, _target: string, _type: string, options) => ({
          id: (options as { id: string }).id,
        })
      ),
      removeRelationships: vi.fn(),
    };
    coverSource = { notifyCanvasChanged: vi.fn() };
    rasterizer = {
      renderRegion: vi.fn<CanvasRasterizerService['renderRegion']>(() =>
        Promise.resolve(new Blob([new Uint8Array([1, 2, 3])]))
      ),
    };
    const townDoc = new Y.Doc();
    townDoc.getMap('schema').set('snapshot', {
      tabs: [
        { key: 'basics' },
        { key: 'streets', type: 'canvas' },
        { key: 'history', type: 'prose' },
      ],
    });
    const injector = Injector.create({
      providers: [
        { provide: ProjectStateService, useValue: state },
        { provide: ElementTreeService, useClass: ElementTreeService },
        { provide: RelationshipService, useValue: relationships },
        { provide: CoverSourceService, useValue: coverSource },
        { provide: CanvasRasterizerService, useValue: rasterizer },
        { provide: LocalStorageService, useValue: { hasMedia } },
        { provide: MediaSyncService, useValue: { fetchMissingMedia } },
        { provide: SetupService, useValue: { getMode: () => mode } },
        { provide: YDocAccessService, useValue: {} },
        { provide: WorldbuildingService, useValue: { getYDoc: () => townDoc } },
      ],
    });
    tools = canvasTools(injector, new ProjectToolContext(injector));
  });

  it('marks reading as read-only and editing as a write', () => {
    const byName = new Map(tools.map(tool => [tool.name, tool]));
    expect(byName.get('get_canvas')?.readOnly).toBe(true);
    expect(byName.get('edit_canvas')?.writes).toBe(true);
  });

  describe('get_canvas', () => {
    it('reads a canvas nobody has drawn on', async () => {
      const { data, error } = await callTool(tools, 'get_canvas', {
        elementId: 'map',
      });
      expect(error).toBeUndefined();
      expect(data).toMatchObject({
        elementId: 'map',
        elementName: 'World Map',
        background: '#FFFFFF',
        layers: [],
        objects: [],
      });
    });

    it('reads synced contents over its metadata', async () => {
      canvases.set('map', { layers: [LAYER], objects: [] });
      state.updateElementMetadata('map', {
        canvasConfig: JSON.stringify({ layers: [], objects: [] }),
      });
      const { data } = await callTool(tools, 'get_canvas', {
        elementId: 'map',
      });
      expect(data.layers).toEqual([LAYER]);
    });

    it('reads a canvas that only exists in its metadata', async () => {
      state.updateElementMetadata('map', {
        canvasConfig: JSON.stringify({
          layers: [LAYER],
          objects: [],
          background: '#123456',
        }),
      });
      const { data } = await callTool(tools, 'get_canvas', {
        elementId: 'map',
      });
      expect(data.background).toBe('#123456');
    });

    it('passes its arguments on, and reports what it refuses', async () => {
      canvases.set('map', { layers: [LAYER], objects: [] });
      const { error } = await callTool(tools, 'get_canvas', {
        elementId: 'map',
        limit: 0,
      });
      expect(error).toContain('limit');
    });

    it('refuses anything but a canvas', async () => {
      const notCanvas = await callTool(tools, 'get_canvas', {
        elementId: 'ch1',
      });
      expect(notCanvas.error).toContain('not a CANVAS');
      const missing = await callTool(tools, 'get_canvas', {
        elementId: 'nope',
      });
      expect(missing.error).toContain('No element');
    });
  });

  describe('render_canvas', () => {
    const FRAME = {
      id: 'page',
      name: 'Cover',
      kind: 'canvas' as const,
      x: 0,
      y: 0,
      width: 500,
      height: 1000,
      visible: true,
    };

    async function render(input: Record<string, unknown> = {}) {
      const tool = tools.find(t => t.name === 'render_canvas');
      return (await toModelContextTool(tool as WebMcpToolDefinition).execute({
        elementId: 'map',
        ...input,
      })) as ToolResult;
    }

    it('is read-only', () => {
      expect(tools.find(t => t.name === 'render_canvas')?.readOnly).toBe(true);
    });

    it("returns the app's own drawing as an image, with details", async () => {
      canvases.set('map', { layers: [LAYER], objects: [], frames: [FRAME] });

      const result = await render({ maxSize: 800 });

      expect(rasterizer.renderRegion).toHaveBeenCalledWith(
        canvases.get('map'),
        FRAME,
        expect.objectContaining({
          pixelRatio: 0.8,
          mimeType: 'image/png',
          background: '#FFFFFF',
        }),
        expect.anything()
      );
      expect(result.isError).toBeUndefined();
      expect(result.content[1]).toEqual({
        type: 'image',
        data: 'AQID',
        mimeType: 'image/png',
      });
      expect(result.structuredContent).toMatchObject({
        elementName: 'World Map',
        shows: 'Cover',
        image: { width: 400, height: 800 },
      });
    });

    it('draws on the page colour of the canvas', async () => {
      canvases.set('map', {
        layers: [LAYER],
        objects: [],
        frames: [FRAME],
        background: '#101010',
      });
      await render();
      expect(rasterizer.renderRegion).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ background: '#101010' }),
        expect.anything()
      );
    });

    describe('images and waiting', () => {
      const image = (id: string, x = 0) => ({
        id,
        layerId: 'l1',
        type: 'image' as const,
        name: `Picture ${id}`,
        src: `media://${id}.png`,
        x,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        width: 100,
        height: 100,
      });
      const fontsDescriptor = Object.getOwnPropertyDescriptor(
        document,
        'fonts'
      );

      afterEach(() => {
        if (fontsDescriptor) {
          Object.defineProperty(document, 'fonts', fontsDescriptor);
        } else {
          delete (document as { fonts?: unknown }).fonts;
        }
      });

      it('says which images in the area could not be loaded', async () => {
        canvases.set('map', {
          layers: [LAYER],
          frames: [FRAME],
          objects: [image('here'), image('there', 5000)],
        });
        rasterizer.renderRegion.mockImplementation(
          (_contents, _rect, _options, hooks) => {
            hooks?.onFailedImages?.(['here', 'there']);
            return Promise.resolve(new Blob([new Uint8Array([1, 2, 3])]));
          }
        );

        const result = await render();

        const { warnings } = result.structuredContent as {
          warnings: string[];
        };
        expect(warnings).toContain(
          'Image "Picture here" could not be loaded, so it shows as a placeholder.'
        );
        expect(warnings.join(' ')).not.toContain('Picture there" could');
      });

      it('passes on a cancellation, and reports it as one', async () => {
        canvases.set('map', { layers: [LAYER], objects: [], frames: [FRAME] });
        const controller = new AbortController();
        rasterizer.renderRegion.mockImplementation(() => {
          controller.abort();
          return Promise.resolve(null);
        });
        const tool = tools.find(t => t.name === 'render_canvas');

        const result = (await toModelContextTool(
          tool as WebMcpToolDefinition
        ).execute(
          { elementId: 'map' },
          { signal: controller.signal }
        )) as ToolResult;

        expect(rasterizer.renderRegion).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.objectContaining({ signal: controller.signal })
        );
        expect(result.isError).toBe(true);
        expect(result.content[0]).toMatchObject({
          text: expect.stringContaining('cancelled'),
        });
      });

      it('answers bad arguments without waiting for fonts', async () => {
        Object.defineProperty(document, 'fonts', {
          configurable: true,
          value: { load: () => new Promise(() => undefined) },
        });
        canvases.set('map', {
          layers: [LAYER],
          frames: [FRAME],
          objects: [
            {
              id: 't',
              layerId: 'l1',
              type: 'text',
              text: 'Title',
              x: 0,
              y: 0,
              rotation: 0,
              scaleX: 1,
              scaleY: 1,
              visible: true,
              locked: false,
              fontSize: 20,
              fontFamily: 'Lato',
              fontStyle: 'normal',
              fill: '#000',
              width: 0,
              align: 'left',
            },
          ],
        });

        const result = await render({ maxSize: 1 });

        expect(result.isError).toBe(true);
        expect(result.content[0]).toMatchObject({
          text: expect.stringContaining('maxSize'),
        });
      });
    });

    it('warns about what runs off the page', async () => {
      canvases.set('map', {
        layers: [LAYER],
        frames: [FRAME],
        objects: [
          {
            id: 'r',
            layerId: 'l1',
            type: 'shape',
            shapeType: 'rect',
            x: 450,
            y: 10,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            locked: false,
            width: 100,
            height: 10,
            stroke: '#000',
            strokeWidth: 1,
          },
        ],
      });
      const result = await render();
      expect(
        (result.structuredContent as { warnings: string[] }).warnings[0]
      ).toContain('runs past the right');
    });

    it('reports what it cannot honour', async () => {
      const result = await render({ frameId: 'nope' });
      expect(result.isError).toBe(true);
      expect(rasterizer.renderRegion).not.toHaveBeenCalled();
    });

    it('says when the browser refuses to draw it', async () => {
      canvases.set('map', { layers: [LAYER], objects: [], frames: [FRAME] });
      rasterizer.renderRegion.mockResolvedValue(null);
      const result = await render();
      expect(result.isError).toBe(true);
      expect(result.content[0]).toMatchObject({
        text: expect.stringContaining('could not draw'),
      });
    });
  });

  describe('on a canvas tab', () => {
    const tab = { elementId: 'town', tabKey: 'streets' };

    it('reads the canvas of the tab, not of the element', async () => {
      canvases.set('town#streets', { layers: [LAYER], objects: [] });
      const { data, error } = await callTool(tools, 'get_canvas', tab);
      expect(error).toBeUndefined();
      expect(data).toMatchObject({
        elementId: 'town',
        elementName: 'Town',
        tabKey: 'streets',
        layers: [LAYER],
      });
    });

    it('draws it', async () => {
      canvases.set('town#streets', {
        layers: [LAYER],
        objects: [],
        frames: [
          {
            id: 'page',
            name: 'Page',
            kind: 'canvas',
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            visible: true,
          },
        ],
      });
      const { data, error } = await callTool(tools, 'render_canvas', tab);
      expect(error).toBeUndefined();
      expect(data).toMatchObject({ elementId: 'town', tabKey: 'streets' });
    });

    it('edits it, keeping what only its metadata holds', async () => {
      state.updateElementMetadata('town', {
        'canvasConfig#streets': JSON.stringify({
          layers: [LAYER],
          objects: [],
          background: '#123456',
        }),
      });
      const { data, error } = await callTool(tools, 'edit_canvas', {
        ...tab,
        add: [{ id: 'title', type: 'text', text: 'Market' }],
      });

      expect(error).toBeUndefined();
      expect(data).toMatchObject({
        elementId: 'town',
        tabKey: 'streets',
        created: ['title'],
      });
      expect(canvases.get('town#streets')).toMatchObject({
        background: '#123456',
        objects: [{ id: 'title' }],
      });
      expect(canvases.has('town')).toBe(false);
      expect(coverSource.notifyCanvasChanged).toHaveBeenCalledWith(
        'town#streets',
        expect.anything()
      );
    });

    it('refuses other tabs, and a missing tabKey', async () => {
      const prose = await callTool(tools, 'edit_canvas', {
        elementId: 'town',
        tabKey: 'history',
        add: [{ type: 'text', text: 'x' }],
      });
      expect(prose.error).toContain('is a prose tab, not a canvas tab');
      expect(state.applyCanvasEdit).not.toHaveBeenCalled();

      const without = await callTool(tools, 'get_canvas', {
        elementId: 'town',
      });
      expect(without.error).toContain('pass its tabKey');

      const canvas = await callTool(tools, 'get_canvas', {
        elementId: 'map',
        tabKey: 'streets',
      });
      expect(canvas.error).toContain('tabKey is only for tabs');
    });
  });

  describe('edit_canvas', () => {
    it('writes the change as an external edit, so an open tab shows it', async () => {
      const { data, error } = await callTool(tools, 'edit_canvas', {
        elementId: 'map',
        add: [{ id: 'title', type: 'text', text: 'Northreach' }],
      });

      expect(error).toBeUndefined();
      expect(data).toMatchObject({
        success: true,
        elementId: 'map',
        created: ['title'],
        objectCount: 1,
        undo: { delete: ['title'] },
      });
      expect(state.applyCanvasEdit).toHaveBeenCalledWith(
        'map',
        expect.objectContaining({ upserts: [expect.anything()] }),
        { external: true }
      );
      expect(canvases.get('map')?.objects[0]).toMatchObject({ id: 'title' });
    });

    describe('placing an image', () => {
      const place = (src: string) =>
        callTool(tools, 'edit_canvas', {
          elementId: 'map',
          add: [{ id: 'img', type: 'image', src, width: 10, height: 10 }],
        });

      it('accepts one this browser has, without asking the server', async () => {
        hasMedia.mockResolvedValue(true);

        const { error } = await place('media://img-1.png');

        expect(error).toBeUndefined();
        expect(hasMedia).toHaveBeenCalledWith(expect.any(String), 'img-1');
        expect(fetchMissingMedia).not.toHaveBeenCalled();
      });

      it('fetches one this browser does not have yet', async () => {
        fetchMissingMedia.mockResolvedValue(true);

        const { error } = await place('media://img-1.png');

        expect(error).toBeUndefined();
        expect(fetchMissingMedia).toHaveBeenCalledWith(
          expect.any(String),
          'img-1.png'
        );
      });

      it('refuses one that is nowhere, writing nothing', async () => {
        const { error } = await place('media://typo.png');

        expect(error).toContain('typo.png');
        expect(state.applyCanvasEdit).not.toHaveBeenCalled();
      });

      it('does not ask a server when there is none', async () => {
        mode = 'local';

        const { error } = await place('media://typo.png');

        expect(error).toContain('typo.png');
        expect(fetchMissingMedia).not.toHaveBeenCalled();
      });

      it('cannot fetch an id-only reference, which names no file', async () => {
        const { error } = await place('media:img-1');

        expect(error).toContain('media:img-1');
        expect(hasMedia).toHaveBeenCalledWith(expect.any(String), 'img-1');
        expect(fetchMissingMedia).not.toHaveBeenCalled();
      });
    });

    it('tells the live cover about the new contents', async () => {
      await callTool(tools, 'edit_canvas', {
        elementId: 'map',
        add: [{ id: 'a', type: 'pin', label: 'a' }],
      });
      expect(coverSource.notifyCanvasChanged).toHaveBeenCalledWith(
        'map',
        canvases.get('map')
      );
    });

    it('seeds a canvas that only exists in its metadata before editing', async () => {
      const object = {
        id: 'old',
        layerId: 'l1',
        type: 'pin',
        x: 0,
        y: 0,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        visible: true,
        locked: false,
        label: 'Old',
        icon: 'place',
        color: '#000',
      };
      state.updateElementMetadata('map', {
        canvasConfig: JSON.stringify({ layers: [LAYER], objects: [object] }),
      });

      await callTool(tools, 'edit_canvas', {
        elementId: 'map',
        add: [{ id: 'new', type: 'pin', label: 'New' }],
      });

      expect(state.applyCanvasEdit).toHaveBeenCalledTimes(2);
      expect(canvases.get('map')?.objects.map(o => o.id)).toEqual([
        'old',
        'new',
      ]);
    });

    it('writes nothing when any part of the request is invalid', async () => {
      const { error } = await callTool(tools, 'edit_canvas', {
        elementId: 'map',
        add: [{ type: 'pin', label: 'a' }],
        delete: ['nope'],
      });
      expect(error).toContain('no object with id "nope"');
      expect(state.applyCanvasEdit).not.toHaveBeenCalled();
      expect(coverSource.notifyCanvasChanged).not.toHaveBeenCalled();
    });

    it('refuses while the user can only read', async () => {
      state.canWrite.set(false);
      const { error } = await callTool(tools, 'edit_canvas', {
        elementId: 'map',
        add: [{ type: 'pin', label: 'a' }],
      });
      expect(error).toContain('read access');
      expect(state.applyCanvasEdit).not.toHaveBeenCalled();
    });

    it('backs a link with the relationship its object refers to', async () => {
      await callTool(tools, 'edit_canvas', {
        elementId: 'map',
        add: [{ id: 'p', type: 'pin', label: 'Town', linkedElementId: 'town' }],
      });

      const pin = canvases.get('map')?.objects[0] as unknown as {
        relationshipId: string;
      };
      expect(relationships.addRelationship).toHaveBeenCalledWith(
        'map',
        'town',
        'canvas-pin',
        { id: pin.relationshipId }
      );
    });

    it('refuses a link to an element that does not exist', async () => {
      const { error } = await callTool(tools, 'edit_canvas', {
        elementId: 'map',
        add: [{ type: 'pin', label: 'a', linkedElementId: 'nope' }],
      });
      expect(error).toContain('no element');
    });

    it('removes the relationship of a deleted pin', async () => {
      canvases.set('map', {
        layers: [LAYER],
        objects: [
          {
            id: 'p',
            layerId: 'l1',
            type: 'pin',
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            locked: false,
            label: 'Town',
            icon: 'place',
            color: '#000',
            linkedElementId: 'town',
            relationshipId: 'r1',
          },
        ],
      });
      await callTool(tools, 'edit_canvas', {
        elementId: 'map',
        delete: ['p'],
      });
      expect(relationships.removeRelationships).toHaveBeenCalledWith(['r1']);
    });
  });
});
