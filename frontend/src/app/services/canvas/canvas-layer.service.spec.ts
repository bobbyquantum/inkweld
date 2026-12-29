import { TestBed } from '@angular/core/testing';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { CanvasService } from './canvas.service';
import { CanvasLayerService } from './canvas-layer.service';

describe('CanvasLayerService', () => {
  let service: CanvasLayerService;
  let canvasService: any;
  let dialog: any;

  beforeEach(() => {
    canvasService = {
      activeConfig: vi.fn(() => null),
      addLayer: vi.fn(() => 'new-layer'),
      updateLayer: vi.fn(),
      duplicateLayer: vi.fn(),
      removeLayer: vi.fn(),
      getObjectsForLayer: vi.fn(() => []),
    };
    dialog = {
      openRenameDialog: vi.fn().mockResolvedValue(null),
      openConfirmationDialog: vi.fn().mockResolvedValue(false),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        CanvasLayerService,
        { provide: CanvasService, useValue: canvasService },
        { provide: DialogGatewayService, useValue: dialog },
      ],
    });
    service = TestBed.inject(CanvasLayerService);
  });

  describe('addLayer', () => {
    it('returns the new layer id from canvasService', () => {
      expect(service.addLayer()).toBe('new-layer');
    });

    it('returns null when canvasService.addLayer returns falsy', () => {
      canvasService.addLayer.mockReturnValue(null);
      expect(service.addLayer()).toBeNull();
    });
  });

  describe('toggleVisibility', () => {
    it('toggles visible=true to false', () => {
      canvasService.activeConfig.mockReturnValue({
        layers: [{ id: 'L1', visible: true }],
        objects: [],
      });
      service.toggleVisibility('L1');
      expect(canvasService.updateLayer).toHaveBeenCalledWith('L1', {
        visible: false,
      });
    });

    it('toggles visible=false to true', () => {
      canvasService.activeConfig.mockReturnValue({
        layers: [{ id: 'L1', visible: false }],
        objects: [],
      });
      service.toggleVisibility('L1');
      expect(canvasService.updateLayer).toHaveBeenCalledWith('L1', {
        visible: true,
      });
    });

    it('does nothing when layer not found', () => {
      canvasService.activeConfig.mockReturnValue({
        layers: [],
        objects: [],
      });
      service.toggleVisibility('missing');
      expect(canvasService.updateLayer).not.toHaveBeenCalled();
    });
  });

  describe('toggleLock', () => {
    it('toggles locked=false to true', () => {
      canvasService.activeConfig.mockReturnValue({
        layers: [{ id: 'L1', locked: false }],
        objects: [],
      });
      service.toggleLock('L1');
      expect(canvasService.updateLayer).toHaveBeenCalledWith('L1', {
        locked: true,
      });
    });

    it('toggles locked=true to false', () => {
      canvasService.activeConfig.mockReturnValue({
        layers: [{ id: 'L1', locked: true }],
        objects: [],
      });
      service.toggleLock('L1');
      expect(canvasService.updateLayer).toHaveBeenCalledWith('L1', {
        locked: false,
      });
    });

    it('does nothing when layer not found', () => {
      canvasService.activeConfig.mockReturnValue({
        layers: [],
        objects: [],
      });
      service.toggleLock('missing');
      expect(canvasService.updateLayer).not.toHaveBeenCalled();
    });
  });

  describe('renameLayer', () => {
    it('opens dialog and returns undefined when dialog is cancelled', async () => {
      canvasService.activeConfig.mockReturnValue({
        layers: [{ id: 'L1', name: 'My Layer' }],
      });
      const result = await service.renameLayer('L1');
      expect(dialog.openRenameDialog).toHaveBeenCalled();
      expect(result).toBeUndefined();
    });

    it('updates layer name and returns new name when dialog confirms', async () => {
      canvasService.activeConfig.mockReturnValue({
        layers: [{ id: 'L1', name: 'Old Name' }],
      });
      dialog.openRenameDialog.mockResolvedValue('  New Name  ');
      const result = await service.renameLayer('L1');
      expect(canvasService.updateLayer).toHaveBeenCalledWith('L1', {
        name: 'New Name',
      });
      expect(result).toBe('  New Name  ');
    });

    it('does not update when dialog returns whitespace-only string', async () => {
      canvasService.activeConfig.mockReturnValue({
        layers: [{ id: 'L1', name: 'Old Name' }],
      });
      dialog.openRenameDialog.mockResolvedValue('   ');
      await service.renameLayer('L1');
      expect(canvasService.updateLayer).not.toHaveBeenCalled();
    });

    it('returns undefined immediately when layer not found', async () => {
      canvasService.activeConfig.mockReturnValue({ layers: [] });
      const result = await service.renameLayer('missing');
      expect(result).toBeUndefined();
      expect(dialog.openRenameDialog).not.toHaveBeenCalled();
    });
  });

  describe('duplicateLayer', () => {
    it('names the copy after the layer', () => {
      canvasService.activeConfig.mockReturnValue({
        layers: [{ id: 'L1', name: 'Forest' }],
        objects: [],
      });
      service.duplicateLayer('L1');
      expect(canvasService.duplicateLayer).toHaveBeenCalledWith(
        'L1',
        'Forest (copy)'
      );
    });

    it.each([null, { layers: [], objects: [] }])(
      'does nothing without the layer (%j)',
      config => {
        canvasService.activeConfig.mockReturnValue(config);
        service.duplicateLayer('missing');
        expect(canvasService.duplicateLayer).not.toHaveBeenCalled();
      }
    );
  });

  describe('deleteLayer', () => {
    it('removes the layer when user confirms', async () => {
      dialog.openConfirmationDialog.mockResolvedValue(true);
      const result = await service.deleteLayer('L1');
      expect(canvasService.removeLayer).toHaveBeenCalledWith('L1');
      expect(result).toBe(true);
    });

    it('does not remove layer when user cancels', async () => {
      dialog.openConfirmationDialog.mockResolvedValue(false);
      const result = await service.deleteLayer('L1');
      expect(canvasService.removeLayer).not.toHaveBeenCalled();
      expect(result).toBe(false);
    });
  });
});
