import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import {
  beforeEach,
  describe,
  expect,
  it,
  type MockedObject,
  vi,
} from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  ARCHIVE_VERSION,
  type ArchiveProgress,
  ImportPhase,
  ProjectArchiveError,
  ProjectArchiveErrorType,
} from '../../models/project-archive';
import { ProjectImportService } from '../../services/project/project-import.service';
import {
  ImportProjectDialogComponent,
  type ImportProjectDialogResult,
} from './import-project-dialog.component';

describe('ImportProjectDialogComponent', () => {
  let component: ImportProjectDialogComponent;
  let fixture: ComponentFixture<ImportProjectDialogComponent>;
  let dialogRef: MockedObject<
    MatDialogRef<ImportProjectDialogComponent, ImportProjectDialogResult>
  >;
  let importService: {
    progress: ReturnType<typeof signal<ArchiveProgress>>;
    isImporting: ReturnType<typeof signal<boolean>>;
    error: ReturnType<typeof signal<string | undefined>>;
    unsent: ReturnType<typeof signal<string | undefined>>;
    loadTakenSlugs: ReturnType<typeof vi.fn>;
    previewArchive: ReturnType<typeof vi.fn>;
    validateSlug: ReturnType<typeof vi.fn>;
    suggestSlug: ReturnType<typeof vi.fn>;
    importProject: ReturnType<typeof vi.fn>;
  };

  const mockPreview = {
    manifest: {
      version: ARCHIVE_VERSION,
      exportedAt: new Date().toISOString(),
      projectTitle: 'Test Project',
      originalSlug: 'test-project',
    },
    project: {
      title: 'Test Project',
      description: 'A test project',
      slug: 'test-project',
      hasCover: false,
    },
    counts: {
      elements: 10,
      documents: 5,
      worldbuildingEntries: 3,
      schemas: 2,
      mediaFiles: 1,
    },
  };

  const mockProject = {
    id: 'proj-1',
    title: 'Test Project',
    slug: 'test-project',
    username: 'testuser',
    createdDate: new Date().toISOString(),
    updatedDate: new Date().toISOString(),
  };

  beforeEach(async () => {
    dialogRef = {
      close: vi.fn(),
    } as unknown as MockedObject<
      MatDialogRef<ImportProjectDialogComponent, ImportProjectDialogResult>
    >;

    importService = {
      progress: signal<ArchiveProgress>({
        phase: ImportPhase.Initializing,
        progress: 0,
        message: 'Ready',
      }),
      isImporting: signal(false),
      error: signal<string | undefined>(undefined),
      unsent: signal<string | undefined>(undefined),
      loadTakenSlugs: vi.fn().mockResolvedValue(undefined),
      previewArchive: vi.fn().mockResolvedValue(mockPreview),
      validateSlug: vi.fn().mockReturnValue({
        valid: true,
        available: true,
      }),
      suggestSlug: vi.fn().mockReturnValue('test-project'),
      importProject: vi.fn().mockResolvedValue(mockProject),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), ImportProjectDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: ProjectImportService, useValue: importService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ImportProjectDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  describe('drag and drop', () => {
    it('should set isDragOver on dragover', () => {
      const event = {
        type: 'dragover',
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      } as unknown as DragEvent;

      component.onDragOver(event);

      expect(component.isDragOver()).toBe(true);
    });

    it('should clear isDragOver on dragleave', () => {
      component.isDragOver.set(true);
      const event = {
        type: 'dragleave',
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      } as unknown as DragEvent;

      component.onDragLeave(event);

      expect(component.isDragOver()).toBe(false);
    });

    it('should process file on drop', async () => {
      const file = new File(['test'], 'test.zip', { type: 'application/zip' });
      const event = {
        type: 'drop',
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        dataTransfer: {
          files: [file],
        },
      } as unknown as DragEvent;

      component.onDrop(event);

      await vi.waitFor(() => {
        expect(importService.previewArchive).toHaveBeenCalledWith(file);
      });
    });
  });

  describe('file selection', () => {
    it('should process selected file', async () => {
      const file = new File(['test'], 'test.zip', { type: 'application/zip' });
      const input = { files: [file] } as unknown as HTMLInputElement;
      const event = { target: input } as unknown as Event;

      component.onFileSelected(event);

      await vi.waitFor(() => {
        expect(importService.previewArchive).toHaveBeenCalledWith(file);
      });
    });

    it('should show error for non-zip file', async () => {
      const file = new File(['test'], 'test.txt', { type: 'text/plain' });
      const input = { files: [file] } as unknown as HTMLInputElement;
      const event = { target: input } as unknown as Event;

      component.onFileSelected(event);

      await vi.waitFor(() => {
        expect(component.parseError()).toContain('ZIP');
      });
    });

    it('should initialize slug control with suggested slug', async () => {
      const file = new File(['test'], 'test.zip', { type: 'application/zip' });
      const input = { files: [file] } as unknown as HTMLInputElement;
      const event = { target: input } as unknown as Event;

      component.onFileSelected(event);

      await vi.waitFor(() => {
        expect(importService.suggestSlug).toHaveBeenCalled();
      });
    });

    it('suggests an address once it knows which are taken', async () => {
      let loaded = (): void => {};
      importService.loadTakenSlugs.mockReturnValue(
        new Promise<void>(resolve => (loaded = resolve))
      );
      const dialog = TestBed.createComponent(
        ImportProjectDialogComponent
      ).componentInstance;
      const file = new File(['test'], 'test.zip', { type: 'application/zip' });
      const input = { files: [file] } as unknown as HTMLInputElement;

      dialog.onFileSelected({ target: input } as unknown as Event);
      await vi.waitFor(() =>
        expect(importService.previewArchive).toHaveBeenCalled()
      );
      await Promise.resolve();
      expect(importService.suggestSlug).not.toHaveBeenCalled();

      loaded();
      await vi.waitFor(() => expect(dialog.step()).toBe('configure'));
      expect(importService.suggestSlug).toHaveBeenCalledWith('test-project');
    });

    it('should handle preview errors', async () => {
      importService.previewArchive.mockRejectedValue(
        new Error('Invalid archive')
      );
      const file = new File(['test'], 'test.zip', { type: 'application/zip' });
      const input = { files: [file] } as unknown as HTMLInputElement;
      const event = { target: input } as unknown as Event;

      component.onFileSelected(event);

      await vi.waitFor(() => {
        expect(component.parseError()).toContain(
          "isn't an Inkweld project archive"
        );
      });
    });
  });

  describe('slug validation', () => {
    beforeEach(async () => {
      const file = new File(['test'], 'test.zip', { type: 'application/zip' });
      const input = { files: [file] } as unknown as HTMLInputElement;
      const event = { target: input } as unknown as Event;
      component.onFileSelected(event);
      await vi.waitFor(() => expect(component.step()).toBe('configure'));
    });

    it('should validate slug format', () => {
      component.form.slug().value.set('INVALID');

      expect(component.form.slug().invalid()).toBe(true);
    });

    it('should require minimum length', () => {
      component.form.slug().value.set('ab');

      expect(
        component.form
          .slug()
          .errors()
          .some(e => e.kind === 'minLength')
      ).toBe(true);
    });

    it('should require maximum length', () => {
      component.form.slug().value.set('a'.repeat(51));

      expect(
        component.form
          .slug()
          .errors()
          .some(e => e.kind === 'maxLength')
      ).toBe(true);
    });

    it('should validate slug availability on change', async () => {
      vi.useFakeTimers();
      try {
        component.form.slug().value.set('valid-slug');
        await vi.advanceTimersByTimeAsync(350);

        expect(importService.validateSlug).toHaveBeenCalledWith('valid-slug');
      } finally {
        vi.useRealTimers();
      }
    });

    it('should set error when slug is taken', async () => {
      vi.useFakeTimers();
      try {
        importService.validateSlug.mockReturnValue({
          valid: true,
          available: false,
          error: 'Slug already exists',
        });

        component.form.slug().value.set('taken-slug');
        await vi.advanceTimersByTimeAsync(350);

        expect(
          component.form
            .slug()
            .errors()
            .some(e => e.kind === 'slugTaken')
        ).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('canImport', () => {
    beforeEach(async () => {
      const file = new File(['test'], 'test.zip', { type: 'application/zip' });
      const input = { files: [file] } as unknown as HTMLInputElement;
      const event = { target: input } as unknown as Event;
      component.onFileSelected(event);
      await vi.waitFor(() => expect(component.step()).toBe('configure'));
    });

    it('should return false when slug is invalid', () => {
      component.form.slug().value.set('');

      expect(component.canImport()).toBe(false);
    });

    it('should return false when validating', () => {
      component.form.slug().value.set('valid-slug');
      component.isValidating.set(true);

      expect(component.canImport()).toBe(false);
    });

    it('should return false when slug is not available', async () => {
      vi.useFakeTimers();
      try {
        importService.validateSlug.mockReturnValue({
          valid: true,
          available: false,
          error: 'Already exists',
        });
        component.form.slug().value.set('taken-slug');
        await vi.advanceTimersByTimeAsync(350);

        expect(component.canImport()).toBe(false);
        expect(component.form.slug().touched()).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    it('should return true when all conditions are met', async () => {
      vi.useFakeTimers();
      try {
        importService.validateSlug.mockReturnValue({
          valid: true,
          available: true,
        });
        component.form.slug().value.set('valid-slug');
        await vi.advanceTimersByTimeAsync(350);

        expect(component.canImport()).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('import process', () => {
    beforeEach(async () => {
      const file = new File(['test'], 'test.zip', { type: 'application/zip' });
      const input = { files: [file] } as unknown as HTMLInputElement;
      const event = { target: input } as unknown as Event;
      component.onFileSelected(event);
      await vi.waitFor(() => expect(component.step()).toBe('configure'));
    });

    it('should start import when onStartImport is called', async () => {
      importService.validateSlug.mockReturnValue({
        valid: true,
        available: true,
      });
      component.form.slug().value.set('my-project');
      component.validationResult.set({ available: true });

      await component.onStartImport();

      expect(importService.importProject).toHaveBeenCalled();
    });

    it('should transition to importing step', async () => {
      importService.validateSlug.mockReturnValue({
        valid: true,
        available: true,
      });
      component.form.slug().value.set('my-project');
      component.validationResult.set({ available: true });

      const importPromise = component.onStartImport();

      expect(component.step()).toBe('importing');
      await importPromise;
    });

    it('should transition to complete step on success', async () => {
      importService.validateSlug.mockReturnValue({
        valid: true,
        available: true,
      });
      component.form.slug().value.set('my-project');
      component.validationResult.set({ available: true });

      await component.onStartImport();

      expect(component.step()).toBe('complete');
      expect(component.importedSlug()).toBe('my-project');
    });

    it('should name what the server did not get', async () => {
      component.form.slug().value.set('my-project');
      component.validationResult.set({ available: true });
      const line = () =>
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="import-unsent"]'
        );

      await component.onStartImport();
      await fixture.whenStable();
      expect(line()).toBeNull();

      importService.unsent.set('My Novel: Chapter Five');
      await fixture.whenStable();
      expect(line()?.textContent).toContain('My Novel: Chapter Five');
    });

    it('should set error on import failure', async () => {
      importService.importProject.mockRejectedValue(new Error('Import failed'));
      importService.validateSlug.mockReturnValue({
        valid: true,
        available: true,
      });
      component.form.slug().value.set('my-project');
      component.validationResult.set({ available: true });

      await component.onStartImport();

      expect(component.step()).toBe('complete');
      expect(component.importError()).toBe('Import failed');
    });

    it.each([
      ['has no room for it', 'QuotaExceededError', /has no room/],
      // As some errors of a browser are
      ['fails without a reason', 'UnknownError', /nothing was imported/],
    ])('says so when the browser %s', async (_what, name, message) => {
      const reason = new DOMException('', name);
      importService.importProject.mockRejectedValue(
        new ProjectArchiveError(
          ProjectArchiveErrorType.StorageError,
          reason.message,
          reason
        )
      );
      component.validationResult.set({ available: true });

      await component.onStartImport();

      expect(component.importError()).toMatch(message);
    });

    describe('when the address is taken by now', () => {
      const slugInput = () =>
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="import-slug-input"]'
        );

      beforeEach(async () => {
        document.body.append(fixture.nativeElement as HTMLElement);
        importService.importProject.mockRejectedValueOnce(
          new ProjectArchiveError(ProjectArchiveErrorType.SlugTaken, 'taken')
        );
        component.validationResult.set({ available: true });

        await component.onStartImport();
        await fixture.whenStable();
        expect(importService.importProject).toHaveBeenCalled();
      });

      it('goes back to the address', () => {
        expect(component.step()).toBe('configure');
        expect(component.importError()).toBeNull();
        expect(document.activeElement).toBe(slugInput());
        expect((fixture.nativeElement as HTMLElement).textContent).toContain(
          'This slug is already taken'
        );
        expect(component.canImport()).toBe(false);
      });

      it('does not call it available when it is typed again', async () => {
        vi.useFakeTimers();
        try {
          component.form.slug().value.set('another-project');
          await vi.advanceTimersByTimeAsync(350);
          expect(component.canImport()).toBe(true);

          // Nothing on this device knows a project there
          component.form.slug().value.set('test-project');
          await vi.advanceTimersByTimeAsync(350);
          expect(component.canImport()).toBe(false);
        } finally {
          vi.useRealTimers();
        }
      });
    });

    it('should not start import if canImport is false', async () => {
      component.form.slug().value.set('');

      await component.onStartImport();

      expect(importService.importProject).not.toHaveBeenCalled();
    });
  });

  describe('navigation', () => {
    it('should go back from configure to file-select', async () => {
      const file = new File(['test'], 'test.zip', { type: 'application/zip' });
      const input = { files: [file] } as unknown as HTMLInputElement;
      const event = { target: input } as unknown as Event;
      component.onFileSelected(event);
      await vi.waitFor(() => expect(component.step()).toBe('configure'));

      component.onBack();

      expect(component.step()).toBe('file-select');
      expect(component.archivePreview()).toBeNull();
      expect(component.archiveFile()).toBeNull();
    });

    it('should go back from complete (with error) to configure', async () => {
      const file = new File(['test'], 'test.zip', { type: 'application/zip' });
      const input = { files: [file] } as unknown as HTMLInputElement;
      const event = { target: input } as unknown as Event;
      component.onFileSelected(event);
      await vi.waitFor(() => expect(component.step()).toBe('configure'));

      component.step.set('complete');
      component.importError.set('Some error');

      component.onBack();

      expect(component.step()).toBe('configure');
      expect(component.importError()).toBeNull();
    });
  });

  describe('dialog close', () => {
    it('should close dialog with success false on cancel', () => {
      component.onCancel();

      expect(dialogRef.close).toHaveBeenCalledWith({ success: false });
    });

    it('should close dialog with success true on successful import', async () => {
      const file = new File(['test'], 'test.zip', { type: 'application/zip' });
      const input = { files: [file] } as unknown as HTMLInputElement;
      const event = { target: input } as unknown as Event;
      component.onFileSelected(event);
      await vi.waitFor(() => expect(component.step()).toBe('configure'));

      importService.validateSlug.mockReturnValue({
        valid: true,
        available: true,
      });
      component.form.slug().value.set('my-project');
      component.validationResult.set({ available: true });

      await component.onStartImport();
      component.onClose();

      expect(dialogRef.close).toHaveBeenCalledWith({
        success: true,
        username: 'testuser',
        slug: 'my-project',
        error: undefined,
      });
    });

    it('should close dialog with error on failed import', async () => {
      const file = new File(['test'], 'test.zip', { type: 'application/zip' });
      const input = { files: [file] } as unknown as HTMLInputElement;
      const event = { target: input } as unknown as Event;
      component.onFileSelected(event);
      await vi.waitFor(() => expect(component.step()).toBe('configure'));

      importService.importProject.mockRejectedValue(new Error('Import failed'));
      importService.validateSlug.mockReturnValue({
        valid: true,
        available: true,
      });
      component.form.slug().value.set('my-project');
      component.validationResult.set({ available: true });

      await component.onStartImport();
      component.onClose();

      expect(dialogRef.close).toHaveBeenCalledWith({
        success: false,
        username: undefined,
        slug: undefined,
        error: 'Import failed',
      });
    });
  });

  describe('formatDate', () => {
    it('should format ISO date string', () => {
      const isoDate = '2024-01-15T10:30:00Z';
      const result = component.formatDate(isoDate);

      // In the machine's locale and time zone.
      expect(result).toBe(
        new Date(isoDate).toLocaleDateString(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      );
    });

    it('should return original string on invalid date', () => {
      const invalidDate = 'not a date';
      const result = component.formatDate(invalidDate);

      expect(result).toBe(invalidDate);
    });
  });

  describe('computed properties', () => {
    beforeEach(async () => {
      const file = new File(['test'], 'test.zip', { type: 'application/zip' });
      const input = { files: [file] } as unknown as HTMLInputElement;
      const event = { target: input } as unknown as Event;
      component.onFileSelected(event);
      await vi.waitFor(() => expect(component.step()).toBe('configure'));
    });

    it('should compute manifest from archive preview', () => {
      expect(component.manifest()).toEqual(mockPreview.manifest);
    });

    it('should compute project data from archive preview', () => {
      expect(component.projectData()).toEqual(mockPreview.project);
    });

    it('should compute counts from archive preview', () => {
      expect(component.counts()).toEqual(mockPreview.counts);
    });

    it('should return null for computed properties when no preview', () => {
      component.archivePreview.set(null);

      expect(component.manifest()).toBeNull();
      expect(component.projectData()).toBeNull();
      expect(component.counts()).toBeNull();
    });
  });
});
