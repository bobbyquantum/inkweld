import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  type CanvasFrame,
  type CanvasImage,
  type CanvasObject,
  type CanvasShape,
  LIGHT_PAGE,
} from '@models/canvas.model';
import {
  type CanvasContents,
  canvasMetadataKey,
  tabCanvasId,
} from '@models/canvas-edit';
import { type CoverSource, coverSourceHash } from '@models/cover-source';
import {
  CanvasRasterizerService,
  type RegionRenderHooks,
} from '@services/canvas/canvas-rasterizer.service';
import { LoggerService } from '@services/core/logger.service';
import { MediaSyncService } from '@services/local/media-sync.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  COVER_IMAGE_MISSING,
  COVER_RENDER_IDLE_MS,
  CoverSourceService,
} from './cover-source.service';
import { ProjectService } from './project.service';
import { ProjectStateService } from './project-state.service';

const frame: CanvasFrame = {
  id: 'F1',
  name: 'Cover',
  kind: 'canvas',
  x: 0,
  y: 0,
  width: 1000,
  height: 1600,
  visible: true,
};

function shape(overrides: Partial<CanvasShape> = {}): CanvasShape {
  return {
    id: 'S1',
    layerId: 'L1',
    type: 'shape',
    shapeType: 'rect',
    x: 10,
    y: 10,
    width: 100,
    height: 50,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    visible: true,
    locked: false,
    fill: '#f00',
    stroke: '#000',
    strokeWidth: 1,
    ...overrides,
  };
}

function photo(overrides: Partial<CanvasImage> = {}): CanvasImage {
  return {
    ...shape(),
    id: 'P1',
    type: 'image',
    src: 'media://photo.png',
    isBackground: true,
    ...overrides,
  };
}

function contents(
  objects: CanvasObject[] = [shape()],
  frames = [frame]
): CanvasContents {
  return {
    layers: [
      {
        id: 'L1',
        name: 'Layer',
        visible: true,
        locked: false,
        opacity: 1,
        order: 0,
      },
    ],
    objects,
    frames,
  };
}

const linked: CoverSource = {
  type: 'canvas',
  elementId: 'canvas-1',
  frameId: 'F1',
};

describe('CoverSourceService', () => {
  let service: CoverSourceService;
  const blob = new Blob(['jpeg'], { type: 'image/jpeg' });

  const projectState = {
    coverSource: signal<CoverSource | undefined>(undefined),
    coverMediaId: signal<string | undefined>(undefined),
    elements: signal<{ id: string; metadata?: Record<string, string> }[]>([]),
    project: signal<{ username: string; slug: string } | undefined>({
      username: 'alice',
      slug: 'novel',
    }),
    connectionSession: signal(1),
    isOwner: signal(true),
    openProjectKey: (): string | null => projectState.projectKey(),
    projectKey: (): string | null => {
      const project = projectState.project();
      return project ? `${project.username}/${project.slug}` : null;
    },
    getCanvasContents: vi.fn<(id: string) => CanvasContents | null>(() => null),
    setCoverSource: vi.fn((source: CoverSource | undefined) => {
      projectState.coverSource.set(source);
    }),
    setRenderedCover: vi.fn(
      (mediaId: string, source: CoverSource | undefined) => {
        projectState.coverMediaId.set(mediaId);
        projectState.coverSource.set(source);
      }
    ),
  };
  const projectService = {
    uploadProjectCover: vi.fn(() => Promise.resolve('cover-42.jpg')),
  };
  const rasterizer = {
    renderRegion: vi.fn(
      (
        _contents: CanvasContents,
        _rect: CanvasFrame,
        _options: object,
        _hooks: RegionRenderHooks
      ) => Promise.resolve<Blob | null>(blob)
    ),
  };
  const mediaSync = { mediaSyncVersion: signal(0) };
  const logger = {
    debug: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    projectState.coverSource.set(undefined);
    projectState.coverMediaId.set(undefined);
    projectState.isOwner.set(true);
    projectState.elements.set([{ id: 'canvas-1' }]);
    projectState.project.set({ username: 'alice', slug: 'novel' });
    projectState.getCanvasContents.mockReturnValue(null);
    rasterizer.renderRegion.mockResolvedValue(blob);

    TestBed.configureTestingModule({
      providers: [
        CoverSourceService,
        { provide: ProjectStateService, useValue: projectState },
        { provide: ProjectService, useValue: projectService },
        { provide: CanvasRasterizerService, useValue: rasterizer },
        { provide: MediaSyncService, useValue: mediaSync },
        { provide: LoggerService, useValue: logger },
      ],
    });
    service = TestBed.inject(CoverSourceService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Let pending promises settle without advancing timers. */
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  describe('link', () => {
    it('renders the cover on the canvas page colour when it has one', async () => {
      const c = { ...contents(), background: '#101010' };
      projectState.getCanvasContents.mockReturnValue(c);

      await service.link('canvas-1', 'F1');

      expect(rasterizer.renderRegion).toHaveBeenCalledWith(
        c,
        frame,
        expect.objectContaining({ background: '#101010' }),
        expect.anything()
      );
    });

    it('links the frame, renders it and uploads the result with its hash', async () => {
      const c = contents();
      projectState.getCanvasContents.mockReturnValue(c);

      const ok = await service.link('canvas-1', 'F1');

      expect(ok).toBe(true);
      expect(projectState.setCoverSource).toHaveBeenCalledWith(linked);
      expect(rasterizer.renderRegion).toHaveBeenCalledWith(
        c,
        frame,
        expect.objectContaining({
          mimeType: 'image/jpeg',
          background: LIGHT_PAGE.background,
          pixelRatio: 1.6,
        }),
        expect.anything()
      );
      expect(projectService.uploadProjectCover).toHaveBeenCalledWith(
        'alice',
        'novel',
        blob
      );
      expect(projectState.setRenderedCover).toHaveBeenCalledWith('cover-42', {
        ...linked,
        renderedHash: coverSourceHash(c, frame),
        drawnHash: coverSourceHash(c, frame),
        renderedAt: expect.any(String),
      });
      expect(service.status()).toBe('idle');
    });

    it('does not upload a blank cover for an empty frame', async () => {
      projectState.getCanvasContents.mockReturnValue(contents([]));

      const ok = await service.link('canvas-1', 'F1');

      expect(ok).toBe(false);
      expect(rasterizer.renderRegion).not.toHaveBeenCalled();
      expect(projectService.uploadProjectCover).not.toHaveBeenCalled();
      expect(projectState.coverSource()).toEqual(linked);
    });

    it('reports an error when the browser refuses to render', async () => {
      projectState.getCanvasContents.mockReturnValue(contents());
      rasterizer.renderRegion.mockResolvedValue(null);

      const ok = await service.link('canvas-1', 'F1');

      expect(ok).toBe(false);
      expect(service.status()).toBe('error');
      expect(service.lastError()).toBe('render-failed');
      expect(projectService.uploadProjectCover).not.toHaveBeenCalled();
    });

    it('leaves a project opened during the upload its own cover', async () => {
      projectState.getCanvasContents.mockReturnValue(contents());
      projectService.uploadProjectCover.mockImplementationOnce(() => {
        projectState.project.set({ username: 'alice', slug: 'diary' });
        projectState.connectionSession.update(n => n + 1);
        return Promise.resolve('cover-42.jpg');
      });

      await service.link('canvas-1', 'F1');

      expect(projectService.uploadProjectCover).toHaveBeenCalledOnce();
      expect(projectState.setRenderedCover).not.toHaveBeenCalled();
      expect(service.status()).toBe('idle');
    });

    describe('and another project', () => {
      const open = (
        slug: string,
        source: CoverSource | undefined,
        ids: string[]
      ): void => {
        projectState.connectionSession.update(n => n + 1);
        projectState.project.set({ username: 'alice', slug });
        projectState.coverSource.set(source && { ...source });
        projectState.elements.set(ids.map(id => ({ id })));
        TestBed.tick();
      };
      const stale: CoverSource = { ...linked, renderedHash: 'old' };

      it('renders the first one again on its next visit', async () => {
        projectState.getCanvasContents.mockReturnValue(contents());
        let endUpload!: (name: string) => void;
        projectService.uploadProjectCover.mockReturnValueOnce(
          new Promise(resolve => (endUpload = resolve))
        );
        open('novel', stale, ['canvas-1']);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(projectService.uploadProjectCover).toHaveBeenCalledOnce();
        open('diary', undefined, []);
        endUpload('cover-1.jpg');
        await vi.advanceTimersByTimeAsync(5_000);
        expect(projectState.setRenderedCover).not.toHaveBeenCalled();

        open('novel', stale, ['canvas-1']);
        await vi.advanceTimersByTimeAsync(5_000);

        expect(projectService.uploadProjectCover).toHaveBeenCalledTimes(2);
        expect(projectState.setRenderedCover).toHaveBeenCalledOnce();
      });

      it('waits for an upload of an earlier visit before it sends the next picture', async () => {
        projectState.getCanvasContents.mockReturnValue(contents());
        let endUpload!: (name: string) => void;
        projectService.uploadProjectCover.mockReturnValueOnce(
          new Promise(resolve => (endUpload = resolve))
        );
        open('novel', stale, ['canvas-1']);
        await vi.advanceTimersByTimeAsync(5_000);
        open('novel', stale, ['canvas-1']);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(rasterizer.renderRegion).toHaveBeenCalledTimes(2);
        expect(projectService.uploadProjectCover).toHaveBeenCalledOnce();

        endUpload('cover-1.jpg');
        await settle();

        expect(projectService.uploadProjectCover).toHaveBeenCalledTimes(2);
        expect(projectState.coverMediaId()).toBe('cover-42');
      });

      it('sends no picture for a project that was left while it waited', async () => {
        projectState.getCanvasContents.mockReturnValue(contents());
        let failUpload!: (error: Error) => void;
        projectService.uploadProjectCover.mockReturnValueOnce(
          new Promise((_, reject) => (failUpload = reject))
        );
        open('novel', stale, ['canvas-1']);
        await vi.advanceTimersByTimeAsync(5_000);
        open('novel', stale, ['canvas-1']);
        await vi.advanceTimersByTimeAsync(5_000);
        open('diary', undefined, []);

        failUpload(new Error('offline'));
        await settle();

        expect(projectService.uploadProjectCover).toHaveBeenCalledOnce();
      });

      it('sends no picture of a frame that was unlinked while it waited', async () => {
        projectState.getCanvasContents.mockReturnValue(contents());
        let endUpload!: (name: string) => void;
        projectService.uploadProjectCover.mockReturnValueOnce(
          new Promise(resolve => (endUpload = resolve))
        );
        open('novel', stale, ['canvas-1']);
        await vi.advanceTimersByTimeAsync(5_000);
        open('novel', stale, ['canvas-1']);
        await vi.advanceTimersByTimeAsync(5_000);
        service.unlink();

        endUpload('cover-1.jpg');
        await settle();

        expect(projectService.uploadProjectCover).toHaveBeenCalledOnce();
        expect(projectState.coverSource()).toBeUndefined();
      });

      it('says nothing about the first one while the next is open', async () => {
        projectState.getCanvasContents.mockReturnValue(contents());
        let failUpload!: (error: Error) => void;
        projectService.uploadProjectCover.mockReturnValueOnce(
          new Promise((_, reject) => (failUpload = reject))
        );
        open('novel', stale, ['canvas-1']);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(service.status()).toBe('rendering');

        open('diary', stale, ['canvas-1']);
        expect(service.status()).toBe('idle');
        rasterizer.renderRegion.mockResolvedValueOnce(null);
        await vi.advanceTimersByTimeAsync(5_000);
        failUpload(new Error('offline'));
        await settle();

        expect(service.status()).toBe('error');
        expect(service.lastError()).toBe('render-failed');
      });

      it('does not paint the last edits of the first one on the next', async () => {
        const drawing = (x: number) => contents([shape({ x })]);
        projectState.getCanvasContents.mockReturnValue(drawing(1));
        open('novel', stale, ['canvas-1']);
        rasterizer.renderRegion.mockReturnValueOnce(new Promise(() => {}));
        await vi.advanceTimersByTimeAsync(5_000);
        // Drawn while the cover is rendered, so not taken up any more.
        service.notifyCanvasChanged('canvas-1', drawing(2));
        void service.flush();
        projectState.getCanvasContents.mockReturnValue(drawing(3));

        open('novel-copy', stale, ['canvas-1']);
        await service.freshCoverBlob();

        expect(rasterizer.renderRegion).toHaveBeenLastCalledWith(
          drawing(3),
          frame,
          expect.anything(),
          expect.anything()
        );
      });

      it('does not hand the picture of the first one to a book of the next', async () => {
        projectState.getCanvasContents.mockReturnValue(contents());
        let paint!: (picture: Blob) => void;
        rasterizer.renderRegion.mockReturnValueOnce(
          new Promise(resolve => (paint = resolve))
        );
        open('novel', stale, ['canvas-1']);
        await vi.advanceTimersByTimeAsync(5_000);
        // An imported copy: the same element and frame ids.
        open('novel-copy', stale, ['canvas-1']);
        const cover = service.freshCoverBlob();
        paint(new Blob(['the first one']));

        expect(await cover).toBe(blob);
        expect(projectService.uploadProjectCover.mock.calls).toEqual([
          ['alice', 'novel-copy', blob],
        ]);
      });
    });

    it('reports an upload failure without leaving the pipeline stuck', async () => {
      projectState.getCanvasContents.mockReturnValue(contents());
      projectService.uploadProjectCover.mockRejectedValueOnce(
        new Error('offline')
      );

      await service.link('canvas-1', 'F1');

      expect(service.status()).toBe('error');
      expect(service.lastError()).toBe('offline');
      expect(projectState.setRenderedCover).not.toHaveBeenCalled();
    });
  });

  describe('unlink', () => {
    it('clears the source and keeps the raster', () => {
      projectState.coverSource.set(linked);
      projectState.coverMediaId.set('cover-1');

      service.unlink();

      expect(projectState.setCoverSource).toHaveBeenCalledWith(undefined);
      expect(projectState.coverMediaId()).toBe('cover-1');
      expect(service.isCoverFrame('canvas-1', 'F1')).toBe(false);
    });
  });

  describe('notifyCanvasChanged', () => {
    const rendered = (c: CanvasContents): CoverSource => ({
      ...linked,
      renderedHash: coverSourceHash(c, frame),
    });

    it('ignores canvases that are not the cover source', () => {
      projectState.coverSource.set(linked);
      service.notifyCanvasChanged('other', contents());
      vi.advanceTimersByTime(COVER_RENDER_IDLE_MS * 2);
      expect(rasterizer.renderRegion).not.toHaveBeenCalled();
      expect(service.status()).toBe('idle');
    });

    it('debounces edits and renders once the canvas goes idle', async () => {
      projectState.coverSource.set(rendered(contents()));
      const edited = contents([shape({ x: 500 })]);

      service.notifyCanvasChanged('canvas-1', contents([shape({ x: 300 })]));
      service.notifyCanvasChanged('canvas-1', edited);
      expect(service.status()).toBe('pending');

      vi.advanceTimersByTime(COVER_RENDER_IDLE_MS - 1);
      expect(rasterizer.renderRegion).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      await settle();

      expect(rasterizer.renderRegion).toHaveBeenCalledTimes(1);
      expect(rasterizer.renderRegion).toHaveBeenCalledWith(
        edited,
        frame,
        expect.anything(),
        expect.anything()
      );
      expect(projectService.uploadProjectCover).toHaveBeenCalledTimes(1);
      expect(projectState.setRenderedCover).toHaveBeenCalledWith(
        'cover-42',
        expect.objectContaining({
          renderedHash: coverSourceHash(edited, frame),
        })
      );
    });

    it('skips edits that leave the rendered inputs unchanged', () => {
      const c = contents();
      projectState.coverSource.set(rendered(c));

      // Same content, a frame border toggle — not part of the hash.
      service.notifyCanvasChanged(
        'canvas-1',
        contents([shape()], [{ ...frame, visible: false }])
      );
      vi.advanceTimersByTime(COVER_RENDER_IDLE_MS * 2);

      expect(rasterizer.renderRegion).not.toHaveBeenCalled();
      expect(service.status()).toBe('idle');
    });

    it('unlinks when the cover frame is deleted', () => {
      projectState.coverSource.set(linked);
      service.notifyCanvasChanged('canvas-1', contents([shape()], []));
      expect(projectState.setCoverSource).toHaveBeenCalledWith(undefined);
    });

    it('flush renders a pending edit immediately', async () => {
      projectState.coverSource.set(rendered(contents()));
      service.notifyCanvasChanged('canvas-1', contents([shape({ x: 999 })]));

      await service.flush();

      expect(rasterizer.renderRegion).toHaveBeenCalledTimes(1);
      expect(projectService.uploadProjectCover).toHaveBeenCalledTimes(1);
      // The debounce was cancelled; nothing renders twice.
      vi.advanceTimersByTime(COVER_RENDER_IDLE_MS * 2);
      await settle();
      expect(rasterizer.renderRegion).toHaveBeenCalledTimes(1);
    });

    it('flush is a no-op with nothing pending', async () => {
      await service.flush();
      expect(rasterizer.renderRegion).not.toHaveBeenCalled();
    });
  });

  describe('freshCoverBlob', () => {
    it('returns null when the cover is not canvas-linked', async () => {
      await expect(service.freshCoverBlob()).resolves.toBeNull();
      expect(rasterizer.renderRegion).not.toHaveBeenCalled();
    });

    it('renders fresh and refreshes a stale stored raster', async () => {
      const c = contents();
      projectState.getCanvasContents.mockReturnValue(c);
      projectState.coverSource.set({ ...linked, renderedHash: 'stale' });

      await expect(service.freshCoverBlob()).resolves.toBe(blob);
      expect(projectService.uploadProjectCover).toHaveBeenCalledTimes(1);
    });

    it('renders fresh without re-uploading when the raster is current', async () => {
      const c = contents();
      projectState.getCanvasContents.mockReturnValue(c);
      projectState.coverSource.set({
        ...linked,
        renderedHash: coverSourceHash(c, frame),
      });

      await expect(service.freshCoverBlob()).resolves.toBe(blob);
      expect(projectService.uploadProjectCover).not.toHaveBeenCalled();
    });

    it('falls back to the legacy metadata snapshot for never-opened canvases', async () => {
      const c = contents();
      projectState.elements.set([
        { id: 'canvas-1', metadata: { canvasConfig: JSON.stringify(c) } },
      ]);
      projectState.coverSource.set(linked);

      await expect(service.freshCoverBlob()).resolves.toBe(blob);
      expect(rasterizer.renderRegion).toHaveBeenCalledWith(
        expect.objectContaining({ objects: c.objects }),
        frame,
        expect.anything(),
        expect.anything()
      );
    });
  });

  describe('redraw', () => {
    it('stores the cover even over one that seems to be up to date', async () => {
      const c = contents();
      projectState.getCanvasContents.mockReturnValue(c);
      projectState.coverSource.set({
        ...linked,
        renderedHash: coverSourceHash(c, frame),
      });

      await expect(service.redraw()).resolves.toBe(blob);

      expect(projectService.uploadProjectCover).toHaveBeenCalledOnce();
      expect(projectState.coverMediaId()).toBe('cover-42');
    });

    it('takes up what was drawn since a render that is still running', async () => {
      const drawing = (x: number) => contents([shape({ x })]);
      let paint!: (picture: Blob) => void;
      projectState.coverSource.set(linked);
      projectState.getCanvasContents.mockReturnValue(drawing(1));
      rasterizer.renderRegion.mockReturnValueOnce(
        new Promise(resolve => (paint = resolve))
      );
      void service.freshCoverBlob();
      projectState.getCanvasContents.mockReturnValue(drawing(2));

      const redrawn = service.redraw();
      paint(new Blob(['the first drawing']));

      await expect(redrawn).resolves.toBe(blob);
      expect(rasterizer.renderRegion.mock.calls.map(([c]) => c)).toEqual([
        drawing(1),
        drawing(2),
      ]);
    });

    it('does nothing for a cover that is not live', async () => {
      await expect(service.redraw()).resolves.toBeNull();
      expect(rasterizer.renderRegion).not.toHaveBeenCalled();
    });
  });

  describe('with an image that is not on this device', () => {
    const withPhoto = contents([photo(), shape()]);
    const renderWithout =
      (...ids: string[]) =>
      (
        _contents: CanvasContents,
        _rect: CanvasFrame,
        _options: object,
        hooks: RegionRenderHooks
      ) => {
        hooks.onFailedImages?.(ids);
        return Promise.resolve<Blob | null>(blob);
      };

    beforeEach(() => {
      projectState.getCanvasContents.mockReturnValue(withPhoto);
      projectState.coverSource.set({ ...linked, renderedHash: 'old' });
      rasterizer.renderRegion.mockImplementation(renderWithout('P1'));
    });

    it('stores no cover, and tries again when images have arrived', async () => {
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(rasterizer.renderRegion).toHaveBeenCalledOnce();
      expect(projectService.uploadProjectCover).not.toHaveBeenCalled();
      expect(service.status()).toBe('error');
      expect(service.lastError()).toBe(COVER_IMAGE_MISSING);

      rasterizer.renderRegion.mockImplementation(renderWithout());
      mediaSync.mediaSyncVersion.update(n => n + 1);
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(2_000);

      expect(projectService.uploadProjectCover).toHaveBeenCalledOnce();
      expect(service.status()).toBe('idle');
    });

    it('tries again when images arrived while it was drawing', async () => {
      let endDrawing!: () => void;
      rasterizer.renderRegion.mockImplementationOnce(
        async (...[, , , hooks]) => {
          await new Promise<void>(resolve => (endDrawing = resolve));
          hooks.onFailedImages?.(['P1']);
          return blob;
        }
      );
      rasterizer.renderRegion.mockImplementation(renderWithout());
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(2_000);

      mediaSync.mediaSyncVersion.update(n => n + 1);
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(rasterizer.renderRegion).toHaveBeenCalledOnce();
      endDrawing();
      await vi.advanceTimersByTimeAsync(2_000);

      expect(projectService.uploadProjectCover).toHaveBeenCalledOnce();
    });

    it('hands no drawing to a book', async () => {
      await expect(service.freshCoverBlob()).resolves.toBeNull();
      expect(service.lastError()).toBe(COVER_IMAGE_MISSING);
    });

    it('sees no error where the stored cover shows the same', async () => {
      const hash = coverSourceHash(withPhoto, frame);
      projectState.coverSource.set({
        ...linked,
        renderedHash: hash,
        drawnHash: hash,
      });

      await expect(service.freshCoverBlob()).resolves.toBeNull();
      expect(service.lastError()).toBeNull();

      await expect(service.redraw()).resolves.toBeNull();
      expect(service.lastError()).toBe(COVER_IMAGE_MISSING);
    });

    it('stores the cover when the image is outside its frame', async () => {
      projectState.getCanvasContents.mockReturnValue(
        contents([photo({ isBackground: false, x: 5_000 }), shape()])
      );

      await expect(service.freshCoverBlob()).resolves.toBe(blob);
      expect(projectService.uploadProjectCover).toHaveBeenCalledOnce();
    });
  });

  describe('staleness check on load', () => {
    it('re-renders when the stored hash no longer matches the canvas', async () => {
      const c = contents();
      projectState.getCanvasContents.mockReturnValue(c);

      // A collaborator's render is recorded, then the canvas changed.
      projectState.coverSource.set({ ...linked, renderedHash: 'old' });
      TestBed.tick();
      await settle();
      expect(rasterizer.renderRegion).not.toHaveBeenCalled();

      vi.advanceTimersByTime(2_000);
      await settle();

      expect(rasterizer.renderRegion).toHaveBeenCalledTimes(1);
      expect(projectService.uploadProjectCover).toHaveBeenCalledTimes(1);
    });

    it('does nothing when the raster is already current', async () => {
      const c = contents();
      projectState.getCanvasContents.mockReturnValue(c);
      projectState.coverSource.set({
        ...linked,
        renderedHash: coverSourceHash(c, frame),
      });
      TestBed.tick();
      vi.advanceTimersByTime(2_000);
      await settle();

      expect(rasterizer.renderRegion).not.toHaveBeenCalled();
    });

    describe.each([
      ['a background picture', photo()],
      ['an image', photo({ isBackground: false })],
    ])('of a cover with %s from an earlier version', (_name, picture) => {
      const open = async (): Promise<void> => {
        mediaSync.mediaSyncVersion.update(n => n + 1);
        TestBed.tick();
        await vi.advanceTimersByTimeAsync(2_000);
      };

      beforeEach(() => {
        const c = contents([shape(), picture]);
        projectState.getCanvasContents.mockReturnValue(c);
        projectState.coverSource.set({
          ...linked,
          renderedHash: coverSourceHash(c, frame),
        });
      });

      it('draws and stores it again, once', async () => {
        await open();
        expect(projectService.uploadProjectCover).toHaveBeenCalledOnce();

        await open();
        expect(rasterizer.renderRegion).toHaveBeenCalledOnce();
      });

      it('stores what a book draws', async () => {
        await service.freshCoverBlob();
        expect(projectService.uploadProjectCover).toHaveBeenCalledOnce();
      });

      it('stores nothing for anybody but the owner', async () => {
        projectState.isOwner.set(false);
        await expect(service.freshCoverBlob()).resolves.toBe(blob);
        await expect(service.redraw()).resolves.toBe(blob);
        expect(projectService.uploadProjectCover).not.toHaveBeenCalled();
        expect(projectState.setRenderedCover).not.toHaveBeenCalled();
      });
    });

    it('is left to the owner, as the server takes covers from nobody else', async () => {
      projectState.getCanvasContents.mockReturnValue(contents());
      projectState.isOwner.set(false);
      projectState.coverSource.set({ ...linked, renderedHash: 'old' });
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(rasterizer.renderRegion).not.toHaveBeenCalled();

      projectState.isOwner.set(true);
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(projectService.uploadProjectCover).toHaveBeenCalledOnce();
    });

    it('does not retry the same failing state in a loop', async () => {
      const c = contents();
      projectState.getCanvasContents.mockReturnValue(c);
      rasterizer.renderRegion.mockResolvedValue(null);
      projectState.coverSource.set({ ...linked, renderedHash: 'old' });
      TestBed.tick();
      vi.advanceTimersByTime(2_000);
      await settle();
      expect(rasterizer.renderRegion).toHaveBeenCalledTimes(1);

      // Media sync bumps trigger another check; the same hash is not retried.
      mediaSync.mediaSyncVersion.set(1);
      TestBed.tick();
      vi.advanceTimersByTime(2_000);
      await settle();
      expect(rasterizer.renderRegion).toHaveBeenCalledTimes(1);
    });

    it('waits until the canvas element is present in the project', async () => {
      const c = contents();
      projectState.getCanvasContents.mockReturnValue(c);
      projectState.elements.set([]);
      projectState.coverSource.set({ ...linked, renderedHash: 'old' });
      TestBed.tick();
      vi.advanceTimersByTime(2_000);
      await settle();
      expect(rasterizer.renderRegion).not.toHaveBeenCalled();

      projectState.elements.set([{ id: 'canvas-1' }]);
      TestBed.tick();
      vi.advanceTimersByTime(2_000);
      await settle();
      expect(rasterizer.renderRegion).toHaveBeenCalledTimes(1);
    });
  });

  describe('race protection', () => {
    it('does not record a raster for a frame that was unlinked mid-render', async () => {
      const c = contents();
      projectState.getCanvasContents.mockReturnValue(c);
      let resolveRender: (b: Blob) => void = () => {};
      rasterizer.renderRegion.mockReturnValue(
        new Promise<Blob | null>(resolve => {
          resolveRender = resolve;
        })
      );

      const linking = service.link('canvas-1', 'F1');
      await settle();
      service.unlink();
      resolveRender(blob);
      await linking;

      expect(projectService.uploadProjectCover).not.toHaveBeenCalled();
      expect(projectState.setRenderedCover).not.toHaveBeenCalled();
    });

    it.each<[string, CoverSource | undefined]>([
      ['removed', undefined],
      ['moved to another frame', { ...linked, frameId: 'F2' }],
    ])(
      'does not bring back a link that was %s during the upload',
      async (_name, link) => {
        projectState.getCanvasContents.mockReturnValue(contents());
        projectState.coverMediaId.set('cover-1');
        projectService.uploadProjectCover.mockImplementationOnce(() => {
          projectState.coverSource.set(link);
          return Promise.resolve('cover-42.jpg');
        });

        await service.link('canvas-1', 'F1');

        expect(projectState.coverSource()).toEqual(link);
        // The upload has replaced the picture on the server.
        expect(projectState.coverMediaId()).toBe('cover-42');
      }
    );

    it('keeps a picture that was chosen during the upload', async () => {
      projectState.getCanvasContents.mockReturnValue(contents());
      projectState.coverMediaId.set('cover-1');
      projectService.uploadProjectCover.mockImplementationOnce(() => {
        projectState.coverSource.set(undefined);
        projectState.coverMediaId.set('cover-photo');
        return Promise.resolve('cover-42.jpg');
      });

      await service.link('canvas-1', 'F1');

      expect(projectState.coverMediaId()).toBe('cover-photo');
      expect(projectState.coverSource()).toBeUndefined();
    });
  });

  it('renders a cover from a canvas in a worldbuilding tab', async () => {
    const canvasId = tabCanvasId('hero', 'map');
    projectState.coverSource.set({ ...linked, elementId: canvasId });
    projectState.elements.set([
      {
        id: 'hero',
        metadata: { [canvasMetadataKey(canvasId)]: JSON.stringify(contents()) },
      },
    ]);
    projectState.getCanvasContents.mockReturnValue(null);

    expect(await service.freshCoverBlob()).toBe(blob);
    expect(projectState.getCanvasContents).toHaveBeenCalledWith(canvasId);
  });
});
