import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { CanvasPinDialogComponent } from '@dialogs/canvas-pin-dialog/canvas-pin-dialog.component';
import { CanvasTextDialogComponent } from '@dialogs/canvas-text-dialog/canvas-text-dialog.component';
import type {
  CanvasPin,
  CanvasText,
  CanvasToolSettings,
} from '@models/canvas.model';
import { CanvasService } from '@services/canvas/canvas.service';
import { CanvasPlacementService } from '@services/canvas/canvas-placement.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { CoverSourceService } from '@services/project/cover-source.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { RelationshipService } from '@services/relationship/relationship.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { closedDialog } from '../../../testing/closed-dialog';
import { createCoverSourceMock } from '../../../testing/cover-source.mock';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';

describe('CanvasPlacementService', () => {
  let service: CanvasPlacementService;
  let canvasService: {
    addObject: ReturnType<typeof vi.fn>;
    updateObject: ReturnType<typeof vi.fn>;
    createPin: ReturnType<typeof vi.fn>;
    activeConfig: ReturnType<typeof vi.fn>;
  };
  let dialog: { open: ReturnType<typeof vi.fn> };
  let dialogGateway: { openInsertImageDialog: ReturnType<typeof vi.fn> };
  let localStorage: {
    saveMedia: ReturnType<typeof vi.fn>;
    preCacheMediaUrl: ReturnType<typeof vi.fn>;
  };
  let projectState: {
    project: ReturnType<typeof vi.fn>;
    elements: ReturnType<typeof vi.fn>;
  };
  let relationship: {
    addRelationship: ReturnType<typeof vi.fn>;
    getTypeById: ReturnType<typeof vi.fn>;
  };

  const handlers = {
    ensureLayer: () => 'layer-1',
    pointer: () => ({ x: 100, y: 200 }),
    viewportCenter: () => ({ x: 50, y: 75 }),
    elementId: () => 'elem-1',
  };

  beforeEach(() => {
    canvasService = {
      addObject: vi.fn(),
      updateObject: vi.fn(),
      createPin: vi.fn().mockReturnValue({ id: 'p1', type: 'pin' }),
      activeConfig: vi.fn(() => null),
    };
    dialog = { open: vi.fn() };
    dialogGateway = { openInsertImageDialog: vi.fn() };
    localStorage = {
      saveMedia: vi.fn().mockResolvedValue(undefined),
      preCacheMediaUrl: vi.fn(),
    };
    projectState = {
      project: vi.fn().mockReturnValue({ username: 'u', slug: 's' }),
      elements: vi.fn().mockReturnValue([{ id: 'el-9', name: 'Hero' }]),
    };
    relationship = {
      addRelationship: vi.fn().mockReturnValue({ id: 'rel-1' }),
      getTypeById: vi.fn(() => ({})),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        CanvasPlacementService,
        { provide: CanvasService, useValue: canvasService },
        { provide: MatDialog, useValue: dialog },
        { provide: DialogGatewayService, useValue: dialogGateway },
        { provide: LocalStorageService, useValue: localStorage },
        { provide: ProjectStateService, useValue: projectState },
        { provide: CoverSourceService, useValue: createCoverSourceMock() },
        { provide: RelationshipService, useValue: relationship },
      ],
    });
    service = TestBed.inject(CanvasPlacementService);
    // Nothing to measure with, so a letter counts as half its font's height
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('placePin', () => {
    it('does nothing when pointer is null', () => {
      service.placePin({ ...handlers, pointer: () => null });
      expect(dialog.open).not.toHaveBeenCalled();
    });

    it('opens pin dialog and adds pin on confirm', () => {
      const result = { label: 'A', color: '#fff', linkedElementId: undefined };
      dialog.open.mockReturnValue(closedDialog(result));
      service.placePin(handlers);
      expect(canvasService.createPin).toHaveBeenCalledWith(
        'layer-1',
        100,
        200,
        'A',
        expect.objectContaining({ color: '#fff' })
      );
      expect(canvasService.addObject).toHaveBeenCalled();
    });

    it('skips add when dialog cancelled', () => {
      dialog.open.mockReturnValue(closedDialog());
      service.placePin(handlers);
      expect(canvasService.addObject).not.toHaveBeenCalled();
    });
  });

  describe('placeText', () => {
    const settings: CanvasToolSettings = {
      fill: '#000',
      fontSize: 16,
      fontFamily: 'Arial',
    } as CanvasToolSettings;

    it('does nothing when pointer is null', () => {
      service.placeText({ ...handlers, pointer: () => null }, settings);
      expect(dialog.open).not.toHaveBeenCalled();
    });

    /** What the dialog hands back for a new text. */
    const entered = {
      text: 'Hello',
      color: '#111',
      fontFamily: 'Arial',
      fontStyle: 'normal',
      fontSize: 16,
    };

    it('adds text object on confirm', () => {
      dialog.open.mockReturnValue(closedDialog(entered));
      service.placeText(handlers, settings);
      expect(canvasService.addObject).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'text', text: 'Hello', fill: '#111' })
      );
    });

    it.each([
      ['a canvas without an end', [], 0],
      [
        'a page',
        [{ kind: 'canvas', x: 0, y: 0, width: 300, height: 500 }],
        300,
      ],
    ])('gives a title the room it needs on %s', (_, frames, width) => {
      canvasService.activeConfig.mockReturnValue({ frames });
      dialog.open.mockReturnValue(
        closedDialog({ ...entered, text: 'THE LONG ROAD', fontSize: 100 })
      );
      service.placeText(handlers, settings);
      expect(canvasService.addObject).toHaveBeenCalledWith(
        expect.objectContaining({ width })
      );
    });

    it('uses the typography chosen in the dialog', () => {
      dialog.open.mockReturnValue(
        closedDialog({
          text: 'Hello',
          color: '#111',
          fontFamily: 'EB Garamond',
          fontStyle: 'bold',
          fontSize: 64,
          lineHeight: 1.1,
          letterSpacing: 3,
        })
      );
      service.placeText(handlers, settings);
      expect(canvasService.addObject).toHaveBeenCalledWith(
        expect.objectContaining({
          fontFamily: 'EB Garamond',
          fontStyle: 'bold',
          fontSize: 64,
          lineHeight: 1.1,
          letterSpacing: 3,
        })
      );
    });

    it('offers the drawing colour rather than the shape fill', () => {
      dialog.open.mockReturnValue(closedDialog());
      service.placeText(handlers, {
        ...settings,
        stroke: '#123456',
        fill: '#ffffff',
      });
      expect(dialog.open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          data: expect.objectContaining({ color: '#123456' }),
        })
      );
    });

    it('offers a sample that typing replaces', () => {
      dialog.open.mockReturnValue(closedDialog());
      service.placeText(handlers, settings);
      expect(dialog.open).toHaveBeenCalledWith(
        CanvasTextDialogComponent,
        expect.objectContaining({
          data: expect.objectContaining({ text: 'Text', isSample: true }),
        })
      );
    });
  });

  it.each([
    ['a new pin', CanvasPinDialogComponent, () => service.placePin(handlers)],
    [
      'a new text',
      CanvasTextDialogComponent,
      () => service.placeText(handlers, {} as CanvasToolSettings),
    ],
    [
      'an old text',
      CanvasTextDialogComponent,
      () => service.openTextEditDialog('t1'),
    ],
    [
      'an old pin',
      CanvasPinDialogComponent,
      () => service.openPinEditDialog({ id: 'p1' } as CanvasPin, 'elem-1'),
    ],
  ])(
    'keeps the window for %s open on a click beside it',
    (_, component, open) => {
      canvasService.activeConfig.mockReturnValue({
        objects: [{ id: 't1', type: 'text' }],
      });
      dialog.open.mockReturnValue(closedDialog());
      open();
      expect(dialog.open).toHaveBeenCalledExactlyOnceWith(
        component,
        expect.objectContaining({ disableClose: true })
      );
    }
  );

  describe('placeDefaultShape', () => {
    it('leaves the shape unfilled when fill is switched off', () => {
      const settings: CanvasToolSettings = {
        shapeType: 'rect',
        stroke: '#000',
        strokeWidth: 2,
        fill: '#abc',
        fillEnabled: false,
      } as CanvasToolSettings;
      service.placeDefaultShape(handlers, settings);
      expect(canvasService.addObject).toHaveBeenCalledWith(
        expect.objectContaining({ fill: undefined })
      );
    });

    it('applies the fill when it is switched on', () => {
      const settings: CanvasToolSettings = {
        shapeType: 'rect',
        stroke: '#000',
        strokeWidth: 2,
        fill: '#abc',
        fillEnabled: true,
      } as CanvasToolSettings;
      service.placeDefaultShape(handlers, settings);
      expect(canvasService.addObject).toHaveBeenCalledWith(
        expect.objectContaining({ fill: '#abc' })
      );
    });

    it('creates a rect when shapeType is rect', () => {
      const settings: CanvasToolSettings = {
        shapeType: 'rect',
        stroke: '#000',
        strokeWidth: 2,
        fill: '#abc',
      } as CanvasToolSettings;
      service.placeDefaultShape(handlers, settings);
      expect(canvasService.addObject).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'shape', shapeType: 'rect' })
      );
    });

    it.each([
      ['rect', { x: 50, y: 150, width: 100, height: 100 }],
      ['ellipse', { x: 100, y: 200, width: 100, height: 100 }],
      ['line', { x: 50, y: 200, width: 100, height: 0 }],
      ['arrow', { x: 50, y: 200, width: 100, height: 0 }],
    ] as const)(
      'puts the middle of the %s at the pointer',
      (shapeType, box) => {
        const settings = { shapeType, stroke: '#000', strokeWidth: 2 };
        service.placeDefaultShape(handlers, settings as CanvasToolSettings);
        expect(canvasService.addObject).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ shapeType, ...box })
        );
      }
    );

    it('creates a line with points when shapeType is line', () => {
      const settings: CanvasToolSettings = {
        shapeType: 'line',
        stroke: '#000',
        strokeWidth: 2,
        fill: '#abc',
      } as CanvasToolSettings;
      service.placeDefaultShape(handlers, settings);
      const arg = canvasService.addObject.mock.calls[0][0];
      expect(arg.shapeType).toBe('line');
      expect(arg.points).toEqual([0, 0, 100, 0]);
    });
  });

  describe('openTextEditDialog', () => {
    const text = {
      id: 't1',
      type: 'text',
      text: 'Old',
      name: 'A name of its own',
      fill: '#000',
      fontFamily: 'EB Garamond',
      fontStyle: 'italic',
      fontSize: 20,
      lineHeight: 1.5,
      letterSpacing: 1,
    } as CanvasText;
    /** What the dialog hands back when nothing was changed in it. */
    const unchanged = {
      text: 'Old',
      color: '#000',
      fontFamily: 'EB Garamond',
      fontStyle: 'italic',
      fontSize: 20,
      lineHeight: 1.5,
      letterSpacing: 1,
    };

    beforeEach(() => {
      canvasService.activeConfig.mockReturnValue({ objects: [text] });
    });

    it('offers the text its typography, and saves what comes back', () => {
      dialog.open.mockReturnValue(
        closedDialog({
          text: 'New',
          color: '#222',
          fontFamily: 'Lato',
          fontStyle: 'bold',
          fontSize: 40,
          lineHeight: 1.2,
          letterSpacing: 2,
        })
      );
      service.openTextEditDialog('t1');
      expect(dialog.open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          data: expect.objectContaining({
            fontFamily: 'EB Garamond',
            fontStyle: 'italic',
            fontSize: 20,
            lineHeight: 1.5,
            letterSpacing: 1,
          }),
        })
      );
      expect(canvasService.updateObject).toHaveBeenCalledWith('t1', {
        text: 'New',
        name: 'New',
        fill: '#222',
        fontFamily: 'Lato',
        fontStyle: 'bold',
        fontSize: 40,
        lineHeight: 1.2,
        letterSpacing: 2,
      });
    });

    it('saves only what was changed in the dialog', () => {
      dialog.open.mockReturnValue(
        closedDialog({ ...unchanged, fontSize: 40, lineHeight: undefined })
      );
      service.openTextEditDialog('t1');
      expect(canvasService.updateObject).toHaveBeenCalledWith('t1', {
        fontSize: 40,
        lineHeight: undefined,
      });
    });

    it('keeps the words whole when their font grows', () => {
      canvasService.activeConfig.mockReturnValue({
        objects: [{ ...text, width: 200, letterSpacing: 0 }],
      });
      dialog.open.mockReturnValue(
        closedDialog({ ...unchanged, letterSpacing: 0, fontSize: 200 })
      );
      service.openTextEditDialog('t1');
      expect(canvasService.updateObject).toHaveBeenCalledWith('t1', {
        fontSize: 200,
        width: 300,
      });
    });

    it('saves nothing when nothing was changed', () => {
      dialog.open.mockReturnValue(closedDialog(unchanged));
      service.openTextEditDialog('t1');
      expect(canvasService.updateObject).not.toHaveBeenCalled();
    });

    it('opens nothing for a text that is gone', () => {
      service.openTextEditDialog('gone');
      expect(dialog.open).not.toHaveBeenCalled();
    });
  });

  describe('openPinEditDialog', () => {
    const pin = {
      id: 'p1',
      label: 'old',
      name: 'a name of its own',
      color: '#000',
      linkedElementId: 'el-9',
      relationshipId: 'rel-9',
    } as CanvasPin;

    it('saves only what was changed in the dialog', () => {
      dialog.open.mockReturnValue(
        closedDialog({ label: 'L', color: '#000', linkedElementId: 'el-9' })
      );
      service.openPinEditDialog(pin, 'elem-1');
      expect(canvasService.updateObject).toHaveBeenCalledWith('p1', {
        label: 'L',
        name: 'L',
      });
    });

    it('saves a cleared link', () => {
      dialog.open.mockReturnValue(
        closedDialog({ label: 'old', color: '#000' })
      );
      service.openPinEditDialog(pin, 'elem-1');
      expect(relationship.addRelationship).not.toHaveBeenCalled();
      // Strict: a property that is left out would keep its value
      expect(canvasService.updateObject.mock.lastCall).toStrictEqual([
        'p1',
        { linkedElementId: undefined, relationshipId: undefined },
      ]);
    });

    it('makes a relationship for a link to another element', () => {
      dialog.open.mockReturnValue(
        closedDialog({ label: 'old', color: '#000', linkedElementId: 'el-7' })
      );
      service.openPinEditDialog(pin, 'elem-1');
      expect(relationship.addRelationship.mock.calls[0].slice(0, 2)).toEqual([
        'elem-1',
        'el-7',
      ]);
      expect(canvasService.updateObject).toHaveBeenCalledWith('p1', {
        linkedElementId: 'el-7',
        relationshipId: 'rel-1',
      });
    });
  });

  describe('addImage', () => {
    it('returns early when project is null', async () => {
      projectState.project.mockReturnValue(null);
      await service.addImage(handlers);
      expect(dialogGateway.openInsertImageDialog).not.toHaveBeenCalled();
    });

    it('returns early when dialog returns no media', async () => {
      dialogGateway.openInsertImageDialog.mockResolvedValue(undefined);
      await service.addImage(handlers);
      expect(localStorage.saveMedia).not.toHaveBeenCalled();
    });

    it('saves media when dialog returns a blob', async () => {
      const blob = new Blob(['x'], { type: 'image/png' });
      dialogGateway.openInsertImageDialog.mockResolvedValue({
        mediaId: 'm1',
        imageBlob: blob,
        filename: 'harbour map.png',
      });
      // jsdom Image: stub onload by overriding global Image constructor
      const origImage = global.Image;
      class FakeImage {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        naturalWidth = 80;
        naturalHeight = 60;
        set src(_v: string) {
          setTimeout(() => this.onload?.(), 0);
        }
      }
      (global as any).Image = FakeImage;
      try {
        await service.addImage(handlers);
        await new Promise(r => setTimeout(r, 5));
      } finally {
        (global as any).Image = origImage;
      }
      expect(localStorage.saveMedia).toHaveBeenCalledWith(
        'u/s',
        'm1',
        blob,
        'harbour map.png'
      );
      expect(canvasService.addObject).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'image',
          name: 'harbour map',
          scaleX: 1,
        })
      );
    });

    it('adds nothing when the browser refuses the image', async () => {
      dialogGateway.openInsertImageDialog.mockResolvedValue({
        mediaId: 'm1',
        imageBlob: new Blob(['x'], { type: 'image/png' }),
      });
      localStorage.saveMedia.mockRejectedValue(new Error('The disk is full'));
      vi.spyOn(console, 'error').mockImplementation(() => {});

      await expect(service.addImage(handlers)).resolves.toBeNull();
      expect(localStorage.preCacheMediaUrl).not.toHaveBeenCalled();
      expect(canvasService.addObject).not.toHaveBeenCalled();
    });

    it('uses a picked library image as it is instead of saving a copy', async () => {
      dialogGateway.openInsertImageDialog.mockResolvedValue({
        mediaId: 'upload-1',
        imageBlob: new Blob(['x'], { type: 'image/png' }),
        filename: 'map.png',
        reused: true,
      });
      const origImage = global.Image;
      class FakeImage {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        naturalWidth = 80;
        naturalHeight = 60;
        set src(_v: string) {
          setTimeout(() => this.onload?.(), 0);
        }
      }
      (global as any).Image = FakeImage;
      try {
        await service.addImage(handlers);
      } finally {
        (global as any).Image = origImage;
      }
      expect(localStorage.saveMedia).not.toHaveBeenCalled();
      expect(canvasService.addObject).toHaveBeenCalledWith(
        expect.objectContaining({
          src: expect.stringContaining('upload-1'),
          name: 'map',
        })
      );
    });

    describe('the room it takes', () => {
      /** Add an image of 4000 x 3000 pixels, and see how it is placed. */
      const placed = async (reused?: boolean) => {
        dialogGateway.openInsertImageDialog.mockResolvedValue({
          mediaId: 'm1',
          imageBlob: new Blob(['x'], { type: 'image/png' }),
          reused,
        });
        vi.stubGlobal(
          'Image',
          class {
            onload: (() => void) | null = null;
            naturalWidth = 4000;
            naturalHeight = 3000;
            set src(_url: string) {
              queueMicrotask(() => this.onload?.());
            }
          }
        );
        try {
          return await service.addImage(handlers);
        } finally {
          vi.unstubAllGlobals();
        }
      };

      it('is saved sharp enough to zoom in', async () => {
        await placed();

        expect(dialogGateway.openInsertImageDialog).toHaveBeenCalledWith({
          username: 'u',
          slug: 's',
          maxSize: { width: 4096, height: 4096 },
        });
      });

      it('is no more than pins and texts can stand beside', async () => {
        expect(await placed()).toMatchObject({
          width: 4000,
          height: 3000,
          scaleX: 0.256,
          scaleY: 0.256,
        });
      });

      it('is its own size for a library image, so that scans fit together', async () => {
        expect(await placed(true)).toMatchObject({ scaleX: 1, scaleY: 1 });
      });
    });

    it('scales an image down to fit the canvas-size frame', async () => {
      canvasService.activeConfig.mockReturnValue({
        frames: [
          {
            id: 'F1',
            name: 'Cover',
            kind: 'canvas',
            x: 0,
            y: 0,
            width: 1000,
            height: 1600,
            visible: true,
          },
        ],
      });
      dialogGateway.openInsertImageDialog.mockResolvedValue({
        mediaId: 'm2',
        imageBlob: new Blob(['x'], { type: 'image/png' }),
      });
      const origImage = global.Image;
      class FakeImage {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        naturalWidth = 2000;
        naturalHeight = 1000;
        set src(_v: string) {
          setTimeout(() => this.onload?.(), 0);
        }
      }
      (global as any).Image = FakeImage;
      try {
        await service.addImage(handlers);
        await new Promise(r => setTimeout(r, 5));
      } finally {
        (global as any).Image = origImage;
      }
      // Width-bound: 1000 / 2000 = 0.5, keeps natural size in width/height.
      expect(canvasService.addObject).toHaveBeenCalledWith(
        expect.objectContaining({
          width: 2000,
          height: 1000,
          scaleX: 0.5,
          scaleY: 0.5,
        })
      );
    });
  });
});
