import { inject, Injectable } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import type { CanvasObject } from '@models/canvas.model';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { nanoid } from 'nanoid';

import { CanvasService } from './canvas.service';

@Injectable()
export class CanvasLayerService {
  private readonly canvasService = inject(CanvasService);
  private readonly dialogs = inject(DialogGatewayService);
  private readonly transloco = inject(TranslocoService);

  addLayer(): string | null {
    const layerId = this.canvasService.addLayer();
    return layerId || null;
  }

  toggleVisibility(layerId: string): void {
    const config = this.canvasService.activeConfig();
    const layer = config?.layers.find(l => l.id === layerId);
    if (layer) {
      this.canvasService.updateLayer(layerId, { visible: !layer.visible });
    }
  }

  toggleLock(layerId: string): void {
    const config = this.canvasService.activeConfig();
    const layer = config?.layers.find(l => l.id === layerId);
    if (layer) {
      this.canvasService.updateLayer(layerId, { locked: !layer.locked });
    }
  }

  async renameLayer(layerId: string): Promise<string | undefined> {
    const config = this.canvasService.activeConfig();
    const layer = config?.layers.find(l => l.id === layerId);
    if (!layer) return;

    const newName = await this.dialogs.openRenameDialog({
      currentName: layer.name,
      title: this.transloco.translate('canvas.layerMenu.renameTitle'),
    });
    if (newName?.trim()) {
      this.canvasService.updateLayer(layerId, { name: newName.trim() });
    }
    return newName ?? undefined;
  }

  duplicateLayer(layerId: string): void {
    const config = this.canvasService.activeConfig();
    if (!config) return;

    const layer = config.layers.find(l => l.id === layerId);
    if (!layer) return;

    const newLayerId = this.canvasService.addLayer(`${layer.name} (copy)`);
    if (!newLayerId) return;

    // Pins are annotations, not layer content — duplicating a layer copies
    // its artwork only. Element links are per-object relationships and are
    // not carried onto copies.
    const objectsToCopy = config.objects.filter(
      o => o.layerId === layerId && o.type !== 'pin'
    );
    for (const obj of objectsToCopy) {
      const copy: CanvasObject = {
        ...obj,
        id: nanoid(),
        layerId: newLayerId,
        ...('linkedElementId' in obj
          ? { relationshipId: undefined, linkedElementId: undefined }
          : {}),
      };
      this.canvasService.addObject(copy);
    }
  }

  async deleteLayer(layerId: string): Promise<boolean> {
    const confirmed = await this.dialogs.openConfirmationDialog({
      title: this.transloco.translate('canvas.layerMenu.deleteTitle'),
      message: this.transloco.translate('canvas.layerMenu.deleteMessage'),
      confirmText: this.transloco.translate('delete'),
      cancelText: this.transloco.translate('cancel'),
    });
    if (confirmed) {
      // Pins survive layer deletion; relationship cleanup for the layer's
      // linked artwork happens inside CanvasService.removeLayer.
      this.canvasService.removeLayer(layerId);
      return true;
    }
    return false;
  }
}
