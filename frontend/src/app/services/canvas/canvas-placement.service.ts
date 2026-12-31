import { inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { createMediaUrl } from '@components/image-paste/image-paste-plugin';
import {
  CanvasPinDialogComponent,
  type CanvasPinDialogData,
  type CanvasPinDialogResult,
} from '@dialogs/canvas-pin-dialog/canvas-pin-dialog.component';
import {
  CanvasTextDialogComponent,
  type CanvasTextDialogData,
  type CanvasTextDialogResult,
} from '@dialogs/canvas-text-dialog/canvas-text-dialog.component';
import { TranslocoService } from '@jsverse/transloco';
import type {
  CanvasImage,
  CanvasObject,
  CanvasPin,
  CanvasShape,
  CanvasText,
  CanvasToolSettings,
} from '@models/canvas.model';
import { canvasSizeFrame } from '@models/canvas.model';
import { CanvasService } from '@services/canvas/canvas.service';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { InsertImageService } from '@services/core/insert-image.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { RelationshipService } from '@services/relationship/relationship.service';
import { openFormDialog } from '@utils/form-dialog';
import { nanoid } from 'nanoid';

import { createPinRelationship } from '../../pages/project/tabs/canvas/canvas-pin-helpers';
import { editedTextWidth, newTextWidth } from './canvas-text-width';

/** Pixels an image is saved with at most: a map stays sharp when zoomed in. */
const SAVED_IMAGE_SIZE = { width: 4096, height: 4096 };

/** Room a new image takes at most: beside a larger one, pins would be tiny. */
const NEW_IMAGE_ROOM = { width: 1024, height: Infinity };

/**
 * Callback bag the placement service uses to read transient component state
 * (active layer, pointer position, owning element id) without taking a
 * dependency on the component itself.
 */
export interface PlacementHandlers {
  /** Return the active layer ID (selecting a default if needed), or '' if none. */
  ensureLayer: () => string;
  /** Current canvas-space pointer position, or null. */
  pointer: () => { x: number; y: number } | null;
  /** Center of the visible viewport in canvas coordinates. */
  viewportCenter: () => { x: number; y: number };
  /** ID of the element that owns this canvas (for relationship creation). */
  elementId: () => string;
}

/** Options for {@link CanvasPlacementService.addImage}. */
export interface AddImageOptions {
  /** Place the image as a non-interactive backdrop (map base image). */
  background?: boolean;
  /** Target layer; falls back to the active layer when omitted. */
  layerId?: string;
}

/**
 * Component-scoped service responsible for creating new canvas objects
 * (pins, text, default shapes, images) and editing existing ones.
 *
 * Provided per-component so each `CanvasTabComponent` instance gets its own
 * service bound to the tab's project state.
 */
@Injectable()
export class CanvasPlacementService {
  private readonly canvasService = inject(CanvasService);
  private readonly dialog = inject(MatDialog);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly insertImage = inject(InsertImageService);
  private readonly localStorageService = inject(LocalStorageService);
  private readonly projectState = inject(ProjectStateService);
  private readonly relationshipService = inject(RelationshipService);
  private readonly transloco = inject(TranslocoService);

  /** Open the pin dialog and create a new pin at the current pointer position. */
  placePin(handlers: PlacementHandlers): void {
    const pos = handlers.pointer();
    if (!pos) return;

    const data: CanvasPinDialogData = {
      title: this.transloco.translate('canvas.pinDialog.placePin'),
      label: this.transloco.translate('canvas.pinDialog.newPin'),
      color: '#E53935',
    };
    const dialogRef = openFormDialog<
      CanvasPinDialogComponent,
      CanvasPinDialogData,
      CanvasPinDialogResult
    >(this.dialog, CanvasPinDialogComponent, {
      data,
      width: '420px',
    });
    dialogRef
      .afterClosed()
      .subscribe((result: CanvasPinDialogResult | undefined) => {
        if (!result) return;
        const layerId = handlers.ensureLayer();
        if (!layerId) return;

        let relationshipId: string | undefined;
        if (result.linkedElementId) {
          relationshipId = createPinRelationship(
            this.relationshipService,
            handlers.elementId(),
            result.linkedElementId
          );
        }

        const pin = this.canvasService.createPin(
          layerId,
          pos.x,
          pos.y,
          result.label,
          {
            color: result.color,
            linkedElementId: result.linkedElementId,
            relationshipId,
          }
        );
        this.canvasService.addObject(pin);
      });
  }

  /** Open the text dialog and create a new text object at the pointer position. */
  placeText(handlers: PlacementHandlers, settings: CanvasToolSettings): void {
    const pos = handlers.pointer();
    if (!pos) return;

    const data: CanvasTextDialogData = {
      title: this.transloco.translate('canvas.textDialog.addTitle'),
      text: this.transloco.translate('canvas.textDialog.textLabel'),
      isSample: true,
      // Text takes the drawing colour, not the shape fill — the fill defaults
      // to white, which put invisible labels on the canvas.
      color: settings.stroke,
      fontFamily: settings.fontFamily,
      fontStyle: 'normal',
      fontSize: settings.fontSize,
    };
    const dialogRef = openFormDialog<
      CanvasTextDialogComponent,
      CanvasTextDialogData,
      CanvasTextDialogResult
    >(this.dialog, CanvasTextDialogComponent, {
      data,
      width: '450px',
    });
    dialogRef
      .afterClosed()
      .subscribe((result: CanvasTextDialogResult | undefined) => {
        if (!result) return;
        const layerId = handlers.ensureLayer();
        if (!layerId) return;
        const textObj: CanvasText = {
          id: nanoid(),
          layerId,
          type: 'text',
          x: pos.x,
          y: pos.y,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          visible: true,
          locked: false,
          text: result.text,
          fontSize: result.fontSize,
          fontFamily: result.fontFamily,
          fontStyle: result.fontStyle,
          lineHeight: result.lineHeight,
          letterSpacing: result.letterSpacing,
          fill: result.color,
          width: 0,
          align: 'left',
          opacity: settings.opacity,
          name: result.text.substring(0, 30),
        };
        const page = canvasSizeFrame(this.canvasService.activeConfig()?.frames);
        textObj.width = newTextWidth(textObj, page?.width);
        this.canvasService.addObject(textObj);
      });
  }

  /** Click with shape tool → place a default-sized shape at the pointer position. */
  placeDefaultShape(
    handlers: PlacementHandlers,
    settings: CanvasToolSettings
  ): void {
    const pos = handlers.pointer();
    if (!pos) return;

    const defaultSize = 100;
    const isLinear =
      settings.shapeType === 'line' || settings.shapeType === 'arrow';
    // The middle goes to the pointer, and an ellipse is placed by its middle.
    const left = settings.shapeType === 'ellipse' ? 0 : defaultSize / 2;
    const up = isLinear ? 0 : left;
    const layerId = handlers.ensureLayer();
    if (!layerId) return;
    const shapeObj: CanvasShape = {
      id: nanoid(),
      layerId,
      type: 'shape',
      x: pos.x - left,
      y: pos.y - up,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
      shapeType: settings.shapeType,
      width: defaultSize,
      height: isLinear ? 0 : defaultSize,
      points: isLinear ? [0, 0, defaultSize, 0] : undefined,
      stroke: settings.stroke,
      strokeWidth: settings.strokeWidth,
      fill: settings.fillEnabled ? settings.fill : undefined,
      opacity: settings.opacity,
    };
    this.canvasService.addObject(shapeObj);
  }

  /**
   * Open a dialog to edit an existing text's content and look.
   *
   * It takes an id because the object a node was built from can be many edits
   * old, and the dialog would bring all of its fields back.
   */
  openTextEditDialog(objectId: string): void {
    const obj = this.canvasService
      .activeConfig()
      ?.objects.find(o => o.id === objectId);
    if (obj?.type !== 'text') return;

    const data: CanvasTextDialogData = {
      title: this.transloco.translate('canvas.textDialog.editTitle'),
      text: obj.text,
      color: obj.fill,
      confirmLabel: this.transloco.translate('save'),
      fontFamily: obj.fontFamily,
      fontStyle: obj.fontStyle,
      fontSize: obj.fontSize,
      lineHeight: obj.lineHeight,
      letterSpacing: obj.letterSpacing,
    };
    const dialogRef = openFormDialog<
      CanvasTextDialogComponent,
      CanvasTextDialogData,
      CanvasTextDialogResult
    >(this.dialog, CanvasTextDialogComponent, {
      data,
      width: '450px',
    });
    dialogRef
      .afterClosed()
      .subscribe((result: CanvasTextDialogResult | undefined) => {
        if (!result) return;
        const { color, ...edited } = result;
        this.saveChanges(obj, {
          ...edited,
          fill: color,
          name:
            result.text === obj.text ? obj.name : result.text.substring(0, 30),
          width: editedTextWidth(obj, { ...obj, ...edited }),
        });
      });
  }

  /** Open a dialog to edit an existing pin's label, color, and link target. */
  openPinEditDialog(obj: CanvasPin, elementId: string): void {
    const linkedElement = obj.linkedElementId
      ? this.projectState.elements().find(e => e.id === obj.linkedElementId)
      : undefined;

    const data: CanvasPinDialogData = {
      title: this.transloco.translate('canvas.pinDialog.editTitle'),
      label: obj.label,
      color: obj.color,
      confirmLabel: this.transloco.translate('save'),
      linkedElementId: obj.linkedElementId,
      linkedElementName: linkedElement?.name,
    };
    const dialogRef = openFormDialog<
      CanvasPinDialogComponent,
      CanvasPinDialogData,
      CanvasPinDialogResult
    >(this.dialog, CanvasPinDialogComponent, {
      data,
      width: '420px',
    });
    dialogRef
      .afterClosed()
      .subscribe((result: CanvasPinDialogResult | undefined) => {
        if (!result) return;

        const newLink = result.linkedElementId;
        let relationshipId = obj.relationshipId;
        if (newLink !== obj.linkedElementId) {
          relationshipId = newLink
            ? createPinRelationship(
                this.relationshipService,
                elementId,
                newLink
              )
            : undefined;
        }

        this.saveChanges(obj, {
          label: result.label,
          color: result.color,
          name: result.label === obj.label ? obj.name : result.label,
          linkedElementId: result.linkedElementId,
          relationshipId,
        });
      });
  }

  /**
   * Save the fields a dialog changed. The others stay as they are now, since
   * somebody else may have edited the object while the dialog was open.
   */
  private saveChanges<T extends CanvasObject>(
    shown: T,
    edited: Partial<T>
  ): void {
    const changes = Object.entries(edited).filter(
      ([field, value]) => value !== shown[field as keyof T]
    );
    if (changes.length === 0) return;
    this.canvasService.updateObject(shown.id, Object.fromEntries(changes));
  }

  /**
   * Open the insert-image dialog, store the blob, and place the image.
   * Resolves with the created object once it has been added (or null when the
   * dialog was cancelled, the browser refused the image or it failed to decode).
   */
  async addImage(
    handlers: PlacementHandlers,
    options?: AddImageOptions
  ): Promise<CanvasImage | null> {
    const project = this.projectState.project();
    if (!project) return null;

    const result = await this.dialogGateway.openInsertImageDialog({
      username: project.username,
      slug: project.slug,
      maxSize: SAVED_IMAGE_SIZE,
    });
    if (!result?.mediaId || !result?.imageBlob) return null;

    const projectKey = `${project.username}/${project.slug}`;

    if (!result.reused) {
      const isStored = await this.insertImage.store(
        projectKey,
        result.mediaId,
        result.imageBlob,
        result.filename
      );
      if (!isStored) return null;

      this.localStorageService.preCacheMediaUrl(
        projectKey,
        result.mediaId,
        result.imageBlob
      );
    }

    const blobUrl = URL.createObjectURL(result.imageBlob);
    return new Promise<CanvasImage | null>(resolve => {
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(blobUrl);
        const center = handlers.viewportCenter();
        const layerId = options?.layerId ?? handlers.ensureLayer();
        if (!layerId) {
          resolve(null);
          return;
        }
        // An image larger than the page (canvas-size frame) is scaled down
        // to fit it, so a cover photo dropped onto a cover canvas lands
        // inside the frame instead of spilling past its edges. One from the
        // library otherwise keeps its size, so that scans of a map fit
        // together.
        const page = canvasSizeFrame(this.canvasService.activeConfig()?.frames);
        const room = page ?? (result.reused ? null : NEW_IMAGE_ROOM);
        const scale = room
          ? Math.min(
              1,
              room.width / img.naturalWidth,
              room.height / img.naturalHeight
            )
          : 1;
        const imageObj: CanvasImage = {
          id: nanoid(),
          layerId,
          type: 'image',
          x: center.x - (img.naturalWidth * scale) / 2,
          y: center.y - (img.naturalHeight * scale) / 2,
          rotation: 0,
          scaleX: scale,
          scaleY: scale,
          visible: true,
          locked: false,
          src: createMediaUrl(result.mediaId),
          width: img.naturalWidth,
          height: img.naturalHeight,
          name: result.filename?.replace(/\.[^.]+$/, '') || undefined,
          isBackground: options?.background || undefined,
        };
        this.canvasService.addObject(imageObj);
        resolve(imageObj);
      };
      img.onerror = () => {
        URL.revokeObjectURL(blobUrl);
        resolve(null);
      };
      img.src = blobUrl;
    });
  }
}
