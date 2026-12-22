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

  it('should create', () => {
    expect(component).toBeTruthy();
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

  describe('cancel', () => {
    it('should close dialog without result', () => {
      component.cancel();
      expect(dialogRefMock.close).toHaveBeenCalledWith();
    });
  });

  describe('cancelCropping', () => {
    it('should hide cropper and reset state', () => {
      component.showCropper.set(true);
      component.croppedBlob.set(new Blob(['test']));
      component.pendingFileName.set('test.png');

      component.cancelCropping();

      expect(component.showCropper()).toBe(false);
      expect(component.croppedBlob()).toBeNull();
      expect(component.pendingFileName()).toBe('');
    });
  });

  describe('resetCropperState', () => {
    it('should reset all cropper state', () => {
      component.imageChangedEvent.set({} as Event);
      component.imageBase64.set('base64data');
      component.croppedImage.set('cropped');
      component.croppedBlob.set(new Blob(['test']));
      component.hasImageLoaded.set(true);
      component.isCropperReady.set(true);
      component.hasLoadFailed.set(true);
      component.pendingFileName.set('test.png');

      component.resetCropperState();

      expect(component.imageChangedEvent()).toBeNull();
      expect(component.imageBase64()).toBeUndefined();
      expect(component.croppedImage()).toBeNull();
      expect(component.croppedBlob()).toBeNull();
      expect(component.hasImageLoaded()).toBe(false);
      expect(component.isCropperReady()).toBe(false);
      expect(component.hasLoadFailed()).toBe(false);
      expect(component.pendingFileName()).toBe('');
    });
  });

  describe('onCropperReady', () => {
    it('should set isCropperReady to true', () => {
      expect(component.isCropperReady()).toBe(false);
      component.onCropperReady();
      expect(component.isCropperReady()).toBe(true);
    });
  });

  describe('onImageLoaded', () => {
    it('should set hasImageLoaded to true', () => {
      expect(component.hasImageLoaded()).toBe(false);
      component.onImageLoaded({} as unknown as LoadedImage);
      expect(component.hasImageLoaded()).toBe(true);
    });
  });

  describe('onLoadImageFailed', () => {
    it('should set hasLoadFailed and show error', () => {
      component.showCropper.set(true);
      component.onLoadImageFailed();
      expect(component.hasLoadFailed()).toBe(true);
      expect(component.showCropper()).toBe(false);
      expect(snackBarMock.open).toHaveBeenCalledWith(
        'Failed to load image. Please try another file.',
        'Close',
        { duration: 5000 }
      );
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

    it('returns an uncropped library image itself rather than a copy', () => {
      component.libraryMediaId.set('upload-1');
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

      const result = dialogRefMock.close.mock.calls[0][0];
      expect(result).toMatchObject({
        mediaId: 'upload-1',
        filename: 'map.jpg',
        reused: true,
      });
      expect(result.imageBlob.type).toBe('image/jpeg');
    });

    it('should not close dialog when croppedBlob is null', () => {
      component.croppedBlob.set(null);
      component.applyCroppedImage();
      expect(dialogRefMock.close).not.toHaveBeenCalled();
    });
  });

  describe('aiGenerationStatus', () => {
    it('should return AI generation status from system config', () => {
      systemConfigMock.getAiImageGenerationStatus.mockReturnValue({
        available: true,
      });
      expect(component.aiGenerationStatus()).toEqual({ available: true });
    });
  });

  describe('onFileSelected', () => {
    it('should handle valid image file', () => {
      const file = new File(['test'], 'test.png', { type: 'image/png' });
      const event = {
        target: { files: [file] },
      } as unknown as Event;

      component.onFileSelected(event);

      expect(component.showCropper()).toBe(true);
      expect(component.pendingFileName()).toBe('test.png');
      expect(component.imageChangedEvent()).toBe(event);
    });

    it('should reject invalid file type', () => {
      const file = new File(['test'], 'test.txt', { type: 'text/plain' });
      const event = {
        target: { files: [file] },
      } as unknown as Event;

      component.onFileSelected(event);

      expect(component.showCropper()).toBe(false);
      expect(snackBarMock.open).toHaveBeenCalledWith(
        'Invalid image file. Please select a JPEG or PNG file.',
        'Close',
        { duration: 5000 }
      );
    });

    it('should handle empty files array', () => {
      const event = {
        target: { files: [] },
      } as unknown as Event;

      component.onFileSelected(event);

      expect(component.showCropper()).toBe(false);
    });
  });

  describe('openMediaLibrary', () => {
    it('should do nothing when dialog returns no result', async () => {
      dialogGatewayMock.openMediaSelectorDialog.mockResolvedValue(undefined);

      await component.openMediaLibrary();

      expect(component.showCropper()).toBe(false);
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

  describe('imageCropped', () => {
    it('should set cropped image when event has blob', () => {
      const blob = new Blob(['test'], { type: 'image/png' });
      const event = {
        objectUrl: 'blob:test',
        blob,
      } as unknown as ImageCroppedEvent;

      component.imageCropped(event);

      expect(component.croppedBlob()).toBe(blob);
      expect(component.croppedImage()).toBeTruthy();
    });

    it('should not set cropped image when event has no blob', () => {
      const event = {} as unknown as ImageCroppedEvent;

      component.imageCropped(event);

      expect(component.croppedBlob()).toBeNull();
    });
  });
});
