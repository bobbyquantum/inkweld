import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { type ImageCroppedEvent, type LoadedImage } from 'ngx-image-cropper';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { DialogGatewayService } from '../../services/core/dialog-gateway.service';
import { SystemConfigService } from '../../services/core/system-config.service';
import { ProjectStateService } from '../../services/project/project-state.service';
import {
  InsertImageDialogComponent,
  type InsertImageDialogData,
} from './insert-image-dialog.component';

describe('InsertImageDialogComponent', () => {
  let component: InsertImageDialogComponent;
  let fixture: ComponentFixture<InsertImageDialogComponent>;
  let dialogRefMock: { close: Mock };
  let snackBarMock: { open: Mock };
  let dialogGatewayMock: {
    openMediaSelectorDialog: Mock;
    openImageGenerationDialog: Mock;
  };
  let systemConfigMock: { getAiImageGenerationStatus: Mock };
  let projectStateMock: { getSyncState: Mock };

  const mockDialogData: InsertImageDialogData = {
    username: 'testuser',
    slug: 'test-project',
    description: 'Test description',
  };

  beforeEach(async () => {
    dialogRefMock = { close: vi.fn() };
    snackBarMock = { open: vi.fn() };
    dialogGatewayMock = {
      openMediaSelectorDialog: vi.fn(),
      openImageGenerationDialog: vi.fn(),
    };
    systemConfigMock = {
      getAiImageGenerationStatus: vi.fn().mockReturnValue({ available: true }),
    };
    projectStateMock = {
      getSyncState: vi.fn().mockReturnValue('synced'),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), InsertImageDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: dialogRefMock },
        { provide: MAT_DIALOG_DATA, useValue: mockDialogData },
        { provide: MatSnackBar, useValue: snackBarMock },
        { provide: DialogGatewayService, useValue: dialogGatewayMock },
        { provide: SystemConfigService, useValue: systemConfigMock },
        { provide: ProjectStateService, useValue: projectStateMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(InsertImageDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  describe('initialization', () => {
    it('should initialize with dialog data', () => {
      expect(component.username).toBe('testuser');
      expect(component.slug).toBe('test-project');
      expect(component.description).toBe('Test description');
    });

    it('should initialize with empty description if not provided', async () => {
      const dataWithoutDescription: InsertImageDialogData = {
        username: 'testuser',
        slug: 'test-project',
      };

      TestBed.resetTestingModule();
      await TestBed.configureTestingModule({
        imports: [translocoTestProvider(), InsertImageDialogComponent],
        providers: [
          provideZonelessChangeDetection(),
          { provide: MatDialogRef, useValue: dialogRefMock },
          { provide: MAT_DIALOG_DATA, useValue: dataWithoutDescription },
          { provide: MatSnackBar, useValue: snackBarMock },
          { provide: DialogGatewayService, useValue: dialogGatewayMock },
          { provide: SystemConfigService, useValue: systemConfigMock },
          { provide: ProjectStateService, useValue: projectStateMock },
        ],
      }).compileComponents();

      const newFixture = TestBed.createComponent(InsertImageDialogComponent);
      const newComponent = newFixture.componentInstance;
      newFixture.detectChanges();

      expect(newComponent.description).toBe('');
    });
  });

  describe('applyCroppedImage', () => {
    it('should close dialog with result when croppedBlob exists', () => {
      const testBlob = new Blob(['test'], { type: 'image/png' });
      component.croppedBlob.set(testBlob);

      component.applyCroppedImage();

      expect(dialogRefMock.close).toHaveBeenCalledWith(
        expect.objectContaining({
          mediaId: expect.stringMatching(/^img-/),
          imageBlob: testBlob,
        })
      );
    });

    it('names a cropped copy after the picked file', () => {
      component.croppedBlob.set(new Blob(['test'], { type: 'image/png' }));
      component.pendingFileName.set('Harbour map.jpg');

      component.applyCroppedImage();

      expect(dialogRefMock.close).toHaveBeenCalledWith(
        expect.objectContaining({ filename: 'Harbour map.png' })
      );
    });

    const applyUncropped = (libraryMediaId: string) => {
      component.libraryMediaId.set(libraryMediaId);
      component.pendingFileName.set('map.jpg');
      component.imageBase64.set(`data:image/jpeg;base64,${btoa('jpeg')}`);
      component.onImageLoaded({
        original: { size: { width: 80, height: 60 } },
        transformed: { size: { width: 80, height: 60 } },
      } as unknown as LoadedImage);
      component.imageCropped({
        objectUrl: 'blob:x',
        blob: new Blob(['png'], { type: 'image/png' }),
        imagePosition: { x1: 0, y1: 0, x2: 80, y2: 60 },
      } as unknown as ImageCroppedEvent);
      component.applyCroppedImage();
      return dialogRefMock.close.mock.calls[0][0];
    };

    it('returns an uncropped library image itself rather than a copy', () => {
      const result = applyUncropped('upload-1');

      expect(result).toMatchObject({
        mediaId: 'upload-1',
        filename: 'map.jpg',
        reused: true,
      });
      expect(result.imageBlob.type).toBe('image/jpeg');
    });

    it('copies a cover, whose file goes when the cover is removed', () => {
      const result = applyUncropped('cover-1798146768432');

      expect(result.mediaId).not.toContain('cover');
      expect(result.reused).toBeUndefined();
    });

    it('should not close dialog when croppedBlob is null', () => {
      component.croppedBlob.set(null);
      component.applyCroppedImage();
      expect(dialogRefMock.close).not.toHaveBeenCalled();
    });
  });

  describe('openGenerateDialog', () => {
    it('should do nothing when dialog is cancelled', async () => {
      dialogGatewayMock.openImageGenerationDialog.mockResolvedValue(undefined);

      await component.openGenerateDialog();

      expect(component.showCropper()).toBe(false);
    });

    it('should do nothing when result is not saved', async () => {
      dialogGatewayMock.openImageGenerationDialog.mockResolvedValue({
        saved: false,
      });

      await component.openGenerateDialog();

      expect(component.showCropper()).toBe(false);
    });
  });
});
