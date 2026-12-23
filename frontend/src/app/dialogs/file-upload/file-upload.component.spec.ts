import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { FileUploadComponent } from './file-upload.component';

describe('FileUploadComponent', () => {
  let component: FileUploadComponent;
  let fixture: ComponentFixture<FileUploadComponent>;
  let dialogRef: { close: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    dialogRef = {
      close: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), FileUploadComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: dialogRef },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(FileUploadComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  describe('drag and drop', () => {
    it('should prevent default on dragover', () => {
      const event = {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      } as unknown as DragEvent;

      component.onDragOver(event);

      expect(event.preventDefault).toHaveBeenCalled();
      expect(event.stopPropagation).toHaveBeenCalled();
    });

    it('should select file on drop', () => {
      const mockFile = new File(['content'], 'test.png', {
        type: 'image/png',
      });
      const event = {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        dataTransfer: {
          files: [mockFile],
        },
      } as unknown as DragEvent;

      component.onDrop(event);

      expect(event.preventDefault).toHaveBeenCalled();
      expect(event.stopPropagation).toHaveBeenCalled();
      expect(component.selectedFile).toBe(mockFile);
    });

    it('should handle drop with no files', () => {
      const event = {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        dataTransfer: {
          files: [] as unknown as FileList,
        },
      } as unknown as DragEvent;

      component.onDrop(event);

      expect(component.selectedFile).toBeNull();
    });

    it('should handle drop with null dataTransfer', () => {
      const event = {
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        dataTransfer: null,
      } as unknown as DragEvent;

      component.onDrop(event);

      expect(component.selectedFile).toBeNull();
    });
  });

  describe('file selection', () => {
    it('should select file from input', () => {
      const mockFile = new File(['content'], 'test.png', {
        type: 'image/png',
      });
      const event = {
        target: {
          files: [mockFile],
        },
      } as unknown as Event;

      component.onFileSelected(event);

      expect(component.selectedFile).toBe(mockFile);
    });

    it('refuses a type the server would not store and says so', async () => {
      component.onFileSelected({
        target: {
          files: [new File(['x'], 'notes.txt', { type: 'text/plain' })],
        },
      } as unknown as Event);
      fixture.changeDetectorRef.markForCheck();
      await fixture.whenStable();

      expect(component.selectedFile).toBeNull();
      const error = (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="upload-type-error"]'
      );
      expect(error?.textContent).toContain('notes.txt');
    });

    it('fills in the type a browser leaves blank for Markdown', () => {
      component.onFileSelected({
        target: { files: [new File(['# x'], 'notes.md', { type: '' })] },
      } as unknown as Event);

      expect(component.selectedFile?.type).toBe('text/markdown');
      expect(component.selectedFile?.name).toBe('notes.md');
      expect(component.rejectedName).toBeNull();
    });

    it.each([
      ['photo.PNG', 'image/png'],
      ['draft.pdf', 'application/pdf'],
      ['page.htm', 'text/html'],
      ['theme.mp3', 'audio/mpeg'],
    ])('reads a blank type off the name %s', (name, type) => {
      component.onFileSelected({
        target: { files: [new File(['x'], name, { type: '' })] },
      } as unknown as Event);

      expect(component.selectedFile?.type).toBe(type);
    });

    it('still refuses a blank type whose extension the server would not store', () => {
      component.onFileSelected({
        target: { files: [new File(['x'], 'all.zip', { type: '' })] },
      } as unknown as Event);

      expect(component.selectedFile).toBeNull();
      expect(component.rejectedName).toBe('all.zip');
    });

    it('holds the upload until the image has been checked', async () => {
      let finish!: (bitmap: { close: () => void }) => void;
      vi.stubGlobal(
        'createImageBitmap',
        vi.fn(() => new Promise(resolve => (finish = resolve)))
      );
      const file = new File(['png'], 'real.png', { type: 'image/png' });
      component.onFileSelected({
        target: { files: [file] },
      } as unknown as Event);

      component.onUpload();
      expect(dialogRef.close).not.toHaveBeenCalled();

      finish({ close: vi.fn() });
      await vi.waitFor(() => expect(component.checkingImage).toBeNull());
      vi.unstubAllGlobals();
      component.onUpload();
      expect(dialogRef.close).toHaveBeenCalledWith(file);
    });

    it('refuses a file that is an image by name only', async () => {
      vi.stubGlobal(
        'createImageBitmap',
        vi.fn().mockRejectedValue(new Error('cannot be decoded'))
      );
      component.onFileSelected({
        target: {
          files: [new File(['text'], 'fake.png', { type: 'image/png' })],
        },
      } as unknown as Event);
      await fixture.whenStable();
      await vi.waitFor(() => expect(component.selectedFile).toBeNull());
      await fixture.whenStable();
      vi.unstubAllGlobals();

      const error = (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="upload-type-error"]'
      );
      expect(error?.textContent).toContain('be read as an image');
    });

    it('should handle empty file input', () => {
      const event = {
        target: {
          files: [] as unknown as FileList,
        },
      } as unknown as Event;

      component.onFileSelected(event);

      expect(component.selectedFile).toBeNull();
    });

    it('should handle null files', () => {
      const event = {
        target: {
          files: null,
        },
      } as unknown as Event;

      component.onFileSelected(event);

      expect(component.selectedFile).toBeNull();
    });
  });

  describe('upload', () => {
    it('should close dialog with file when uploading', () => {
      const mockFile = new File(['content'], 'test.png', {
        type: 'image/png',
      });
      component.selectedFile = mockFile;

      component.onUpload();

      expect(dialogRef.close).toHaveBeenCalledWith(mockFile);
    });

    it('should not close dialog when no file selected', () => {
      component.selectedFile = null;

      component.onUpload();

      expect(dialogRef.close).not.toHaveBeenCalled();
    });
  });

  describe('template rendering', () => {
    it('should show upload prompt when no file selected', () => {
      fixture.detectChanges();
      const compiled = fixture.nativeElement as HTMLElement;
      expect(compiled.querySelector('.upload-prompt')).toBeTruthy();
      expect(compiled.querySelector('.file-info')).toBeFalsy();
    });

    it('should disable upload button when no file selected', () => {
      fixture.detectChanges();
      const compiled = fixture.nativeElement as HTMLElement;
      const uploadButton = compiled.querySelector(
        'button[color="primary"]'
      ) as HTMLButtonElement;
      expect(uploadButton.disabled).toBe(true);
    });
  });
});
