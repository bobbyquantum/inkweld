import {
  createEnvironmentInjector,
  EnvironmentInjector,
  signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
  CanvasConfig,
  CanvasObject,
  CanvasPin,
  CanvasShape,
} from '@models/canvas.model';
import { StorageContextService } from '@services/core/storage-context.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { RelationshipService } from '@services/relationship/relationship.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { CanvasService } from './canvas.service';
import { CanvasClipboardService } from './canvas-clipboard.service';

const makeShape = (id: string, layerId = 'L1', x = 10, y = 20): CanvasShape =>
  ({
    id,
    type: 'shape',
    shapeType: 'rect',
    layerId,
    x,
    y,
    width: 100,
    height: 50,
    fill: '#fff',
    stroke: '#000',
    strokeWidth: 1,
  }) as CanvasShape;

const makePin = (id: string, opts: Partial<CanvasPin> = {}): CanvasPin =>
  ({
    id,
    type: 'pin',
    layerId: 'L1',
    x: 5,
    y: 5,
    color: '#f00',
    label: '',
    linkedElementId: undefined,
    relationshipId: undefined,
    ...opts,
  }) as CanvasPin;

describe('CanvasClipboardService', () => {
  let service: CanvasClipboardService;
  let mockCanvas: {
    activeConfig: ReturnType<typeof signal>;
    addObjects: ReturnType<typeof vi.fn>;
    removeObjects: ReturnType<typeof vi.fn>;
  };
  let mockRel: {
    addRelationship: ReturnType<typeof vi.fn>;
    removeRelationship: ReturnType<typeof vi.fn>;
    getTypeById: ReturnType<typeof vi.fn>;
    addRawType: ReturnType<typeof vi.fn>;
  };
  let cfg: CanvasConfig;
  let openProjectKey: ReturnType<typeof signal<string | null>>;
  let prefix: ReturnType<typeof signal<string>>;

  beforeEach(() => {
    openProjectKey = signal<string | null>('ann/novel');
    prefix = signal('srv:1:');
    cfg = {
      layers: [
        {
          id: 'L1',
          name: 'L1',
          order: 0,
          visible: true,
          locked: false,
          opacity: 1,
        },
      ],
      objects: [
        makeShape('s1'),
        makePin('p1', { linkedElementId: 'el-1', relationshipId: 'r-1' }),
      ],
    } as CanvasConfig;

    mockCanvas = {
      activeConfig: signal(cfg),
      addObjects: vi.fn(),
      removeObjects: vi.fn(),
    };
    mockRel = {
      addRelationship: vi.fn(() => ({ id: 'new-rel' })),
      removeRelationship: vi.fn(),
      getTypeById: vi.fn(() => ({})),
      addRawType: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        CanvasClipboardService,
        { provide: CanvasService, useValue: mockCanvas },
        { provide: RelationshipService, useValue: mockRel },
        { provide: ProjectStateService, useValue: { openProjectKey } },
        {
          provide: StorageContextService,
          useValue: { prefixKey: (key: string) => `${prefix()}${key}` },
        },
      ],
    });
    service = TestBed.inject(CanvasClipboardService);
  });

  describe('copy', () => {
    it('places a copy of the object on the clipboard', () => {
      service.copy(['s1']);
      expect(service.clipboard()?.[0].id).toBe('s1');
      // It is a clone, not the same reference
      expect(service.clipboard()?.[0]).not.toBe(cfg.objects[0]);
    });

    it('strips relationshipId from copied pins', () => {
      service.copy(['p1']);
      const c = service.clipboard()?.[0] as CanvasPin;
      expect(c.type).toBe('pin');
      expect(c.relationshipId).toBeUndefined();
      expect(c.linkedElementId).toBe('el-1');
    });

    it('is a no-op for missing object id', () => {
      service.copy(['nope']);
      expect(service.clipboard()).toBeNull();
    });

    it('is a no-op when there is no active config', () => {
      (mockCanvas.activeConfig as any).set(null);
      service.copy(['s1']);
      expect(service.clipboard()).toBeNull();
    });
  });

  describe('cutObjects', () => {
    it('returns true and removes the object on success', () => {
      const ok = service.cutObjects(['s1']);
      expect(ok).toBe(true);
      expect(mockCanvas.removeObjects).toHaveBeenCalledWith(['s1']);
      expect(service.clipboard()?.[0].id).toBe('s1');
    });

    it('delegates relationship cleanup to removeObjects when cutting a pin', () => {
      const ok = service.cutObjects(['p1']);
      expect(ok).toBe(true);
      // Cleanup is centralized in CanvasService.removeObjects; the clipboard
      // must not remove the relationship itself.
      expect(mockRel.removeRelationship).not.toHaveBeenCalled();
      expect(mockCanvas.removeObjects).toHaveBeenCalledWith(['p1']);
    });

    it('returns false for missing object id', () => {
      const ok = service.cutObjects(['nope']);
      expect(ok).toBe(false);
      expect(mockCanvas.removeObjects).not.toHaveBeenCalled();
    });
  });

  describe('paste', () => {
    it('adds nothing when the clipboard is empty', () => {
      const ids = service.paste('L1', { x: 0, y: 0 }, 'el');
      expect(ids).toEqual([]);
      expect(mockCanvas.addObjects).not.toHaveBeenCalled();
    });

    it('adds a new object offset from the paste position', () => {
      service.copy(['s1']);
      const newIds = service.paste('L1', { x: 100, y: 100 }, 'el');
      expect(newIds).toHaveLength(1);
      const added = mockCanvas.addObjects.mock.calls[0][0][0] as CanvasObject;
      expect(added.id).not.toBe('s1');
      expect(added.x).toBe(120);
      expect(added.y).toBe(120);
      expect(added.layerId).toBe('L1');
    });

    it('pastes several objects in one edit, keeping their arrangement', () => {
      cfg.objects.push(makeShape('s2', 'L1', 60, 5));
      service.copy(['s1', 's2']);
      const ids = service.paste('L1', { x: 100, y: 100 }, 'el');
      expect(mockCanvas.addObjects).toHaveBeenCalledTimes(1);
      const added = mockCanvas.addObjects.mock.calls[0][0] as CanvasObject[];
      expect(added.map(o => o.id)).toEqual(ids);
      expect(added.map(o => [o.x, o.y])).toEqual([
        [120, 135],
        [170, 120],
      ]);
    });

    it('creates a fresh relationship when pasting a linked pin', () => {
      service.copy(['p1']);
      service.paste('L1', { x: 0, y: 0 }, 'host-el');
      expect(mockRel.addRelationship).toHaveBeenCalledWith(
        'host-el',
        'el-1',
        expect.any(String)
      );
      const added = mockCanvas.addObjects.mock.calls[0][0][0] as CanvasPin;
      expect(added.relationshipId).toBe('new-rel');
    });

    it('pastes an unlocked copy of a locked object', () => {
      cfg.objects[0].locked = true;
      service.copy(['s1']);
      service.paste('L1', { x: 0, y: 0 }, 'el');

      const [copy] = mockCanvas.addObjects.mock.calls[0][0];
      expect(copy).toMatchObject({ type: 'shape', locked: false });
      expect(cfg.objects[0].locked).toBe(true);
    });

    it('keeps the clipboard after pasting a copied object', () => {
      service.copy(['s1']);
      service.paste('L1', { x: 0, y: 0 }, 'el');
      expect(service.clipboard()).not.toBeNull();
    });

    it('keeps the clipboard after pasting a cut object', () => {
      service.cutObjects(['s1']);
      service.paste('L1', { x: 0, y: 0 }, 'el');
      expect(service.clipboard()?.[0].id).toBe('s1');
    });
  });

  describe('with another canvas open', () => {
    /** Open a canvas: it gets a clipboard service of its own. */
    const openCanvas = () => {
      const canvas = { activeConfig: signal(null), addObjects: vi.fn() };
      const clipboard = createEnvironmentInjector(
        [CanvasClipboardService, { provide: CanvasService, useValue: canvas }],
        TestBed.inject(EnvironmentInjector)
      ).get(CanvasClipboardService);
      return { canvas, clipboard };
    };

    it('pastes there what was cut here', () => {
      service.cutObjects(['p1']);

      const { canvas, clipboard } = openCanvas();
      const [id] = clipboard.paste('other-layer', { x: 0, y: 0 }, 'other-el');

      expect(canvas.addObjects).toHaveBeenCalledWith([
        expect.objectContaining({
          id,
          type: 'pin',
          layerId: 'other-layer',
          linkedElementId: 'el-1',
          relationshipId: 'new-rel',
        }),
      ]);
      expect(id).not.toBe('p1');
      expect(mockRel.addRelationship).toHaveBeenCalledWith(
        'other-el',
        'el-1',
        expect.any(String)
      );
    });

    it('offers it in the same project and profile only', () => {
      service.copy(['s1']);

      openProjectKey.set('ann/other');
      expect(openCanvas().clipboard.clipboard()).toBeNull();
      openProjectKey.set('ann/novel');
      expect(openCanvas().clipboard.clipboard()?.[0].id).toBe('s1');

      prefix.set('local:');
      expect(openCanvas().clipboard.clipboard()).toBeNull();
    });
  });

  describe('duplicate', () => {
    it('clones the object with a new id and offset', () => {
      const ids = service.duplicate(['s1'], 'canvas-el');
      expect(ids).toHaveLength(1);
      const added = mockCanvas.addObjects.mock.calls[0][0][0] as CanvasShape;
      expect(added.id).not.toBe('s1');
      expect(added.x).toBe(30);
      expect(added.y).toBe(40);
    });

    it('adds nothing for an unknown id', () => {
      const ids = service.duplicate(['nope'], 'canvas-el');
      expect(ids).toEqual([]);
      expect(mockCanvas.addObjects).not.toHaveBeenCalled();
    });
  });
});
