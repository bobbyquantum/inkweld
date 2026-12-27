import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  Injector,
  signal,
  untracked,
} from '@angular/core';
import {
  form,
  FormField,
  maxLength,
  minLength,
  pattern,
  required,
  validate,
} from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';

import {
  type ArchiveManifest,
  type ArchiveProject,
  ProjectArchiveError,
  ProjectArchiveErrorType,
} from '../../models/project-archive';
import { ProjectImportService } from '../../services/project/project-import.service';
import { isStorageFull } from '../../utils/storage-full';

export interface ImportProjectDialogResult {
  success: boolean;
  /** Where the imported project is */
  username?: string;
  slug?: string;
  error?: string;
}

type DialogStep = 'file-select' | 'configure' | 'importing' | 'complete';

interface ArchivePreview {
  manifest: ArchiveManifest;
  project: ArchiveProject;
  counts: {
    elements: number;
    documents: number;
    worldbuildingEntries: number;
    schemas: number;
    mediaFiles: number;
  };
}

interface ImportProjectFormValue {
  slug: string;
}

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Why a file could not be read, in words for someone who picked the wrong one. */
function parseErrorKey(error: unknown): string {
  const type = error instanceof ProjectArchiveError ? error.type : null;
  switch (type) {
    case ProjectArchiveErrorType.UnsupportedVersion:
      return 'dialogs.importProject.newerVersion';
    case ProjectArchiveErrorType.VersionMismatch:
      return 'dialogs.importProject.unsupportedVersion';
    default:
      return 'dialogs.importProject.notAnArchive';
  }
}

@Component({
  selector: 'app-import-project-dialog',
  templateUrl: './import-project-dialog.component.html',
  styleUrl: './import-project-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    FormField,
    MatDialogModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatIconModule,
    MatProgressBarModule,
    TranslocoModule,
  ],
})
export class ImportProjectDialogComponent {
  private readonly dialogRef = inject(
    MatDialogRef<ImportProjectDialogComponent, ImportProjectDialogResult>
  );
  private readonly importService = inject(ProjectImportService);
  private readonly transloco = inject(TranslocoService);
  private readonly injector = inject(Injector);

  /** Loaded while the person looks for the file */
  private readonly takenSlugs = this.importService.loadTakenSlugs();
  /** Refused by the server, although nothing here knows a project there */
  private readonly refusedSlugs = new Set<string>();

  readonly step = signal<DialogStep>('file-select');
  readonly isDragOver = signal(false);
  readonly isParsing = signal(false);
  readonly parseError = signal<string | null>(null);

  readonly archivePreview = signal<ArchivePreview | null>(null);
  readonly archiveFile = signal<File | null>(null);
  readonly manifest = computed(() => this.archivePreview()?.manifest ?? null);
  readonly projectData = computed(() => this.archivePreview()?.project ?? null);
  readonly counts = computed(() => this.archivePreview()?.counts ?? null);

  readonly isValidating = signal(false);
  readonly validationResult = signal<{
    available: boolean;
    error?: string;
  } | null>(null);

  readonly importProgress = signal(0);
  readonly importStatus = signal('');
  readonly importError = signal<string | null>(null);
  readonly importedSlug = signal<string | null>(null);
  private importedBy: string | undefined;
  /** What the server didn't get of the imported project */
  readonly unsent = this.importService.unsent;

  readonly slugTaken = signal(false);

  readonly model = signal<ImportProjectFormValue>({ slug: '' });

  readonly form = form(this.model, schemaPath => {
    required(schemaPath.slug, {
      message: this.transloco.translate('dialogs.importProject.slugRequired'),
    });
    minLength(schemaPath.slug, 3, {
      message: this.transloco.translate('dialogs.importProject.slugMinLength'),
    });
    maxLength(schemaPath.slug, 50, {
      message: this.transloco.translate('dialogs.importProject.slugMaxLength'),
    });
    pattern(schemaPath.slug, SLUG_PATTERN, {
      message: this.transloco.translate('dialogs.importProject.slugFormat'),
    });
    validate(schemaPath.slug, () =>
      this.slugTaken()
        ? {
            kind: 'slugTaken',
            message: this.transloco.translate(
              'dialogs.importProject.slugTaken'
            ),
          }
        : null
    );
  });

  constructor() {
    effect(() => {
      const progress = this.importService.progress();
      this.importProgress.set(progress.progress);
      this.importStatus.set(progress.message);
    });

    effect(onCleanup => {
      const slug = this.form.slug().value();
      const staticallyValid =
        slug.length >= 3 && slug.length <= 50 && SLUG_PATTERN.test(slug);
      // Clear stale validation result immediately on any slug change.
      // Use untracked for slugTaken so this effect doesn't re-fire when
      // validateSlugAvailability sets slugTaken(true) — otherwise the
      // effect would immediately reset it to false and defeat the
      // slugTaken validator below.
      this.validationResult.set(null);
      untracked(() => {
        if (this.slugTaken()) {
          this.slugTaken.set(false);
        }
      });
      if (!staticallyValid) {
        return;
      }
      const timer = setTimeout(() => {
        this.validateSlugAvailability(slug);
      }, 300);
      onCleanup(() => clearTimeout(timer));
    });
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragOver.set(false);
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      void this.processFile(files[0]);
    }
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      void this.processFile(input.files[0]);
    }
  }

  private async processFile(file: File): Promise<void> {
    if (!file.name.endsWith('.zip')) {
      this.parseError.set(
        this.transloco.translate('dialogs.importProject.selectZip')
      );
      return;
    }
    this.isParsing.set(true);
    this.parseError.set(null);
    try {
      const preview = await this.importService.previewArchive(file);
      await this.takenSlugs;
      this.archivePreview.set(preview);
      this.archiveFile.set(file);
      const suggestedSlug = this.importService.suggestSlug(
        preview.manifest.originalSlug
      );
      this.model.set({ slug: suggestedSlug });
      this.slugTaken.set(false);
      this.step.set('configure');
      if (this.form.slug().valid()) {
        this.validateSlugAvailability(suggestedSlug);
      }
    } catch (error) {
      this.parseError.set(this.transloco.translate(parseErrorKey(error)));
    } finally {
      this.isParsing.set(false);
    }
  }

  private validateSlugAvailability(slug: string): void {
    this.isValidating.set(true);
    const result = this.importService.validateSlug(slug);
    const available = result.available && !this.refusedSlugs.has(slug);
    this.validationResult.set({ available, error: result.error });
    if (!available) {
      this.slugTaken.set(true);
      // Say why Import is disabled without waiting for the field to be left.
      this.form.slug().markAsTouched();
    } else if (this.slugTaken()) {
      this.slugTaken.set(false);
    }
    this.isValidating.set(false);
  }

  canImport(): boolean {
    return (
      this.form.slug().valid() &&
      !this.isValidating() &&
      (this.validationResult()?.available ?? false)
    );
  }

  async onStartImport(): Promise<void> {
    const file = this.archiveFile();
    if (!this.canImport() || !file) return;
    this.step.set('importing');
    this.importProgress.set(0);
    this.importStatus.set(
      this.transloco.translate('dialogs.importProject.startingImport')
    );
    this.importError.set(null);
    const { slug } = this.model();
    try {
      const project = await this.importService.importProject(file, { slug });
      this.importedBy = project.username;
      this.importedSlug.set(slug);
      this.step.set('complete');
    } catch (error) {
      if (
        error instanceof ProjectArchiveError &&
        error.type === ProjectArchiveErrorType.SlugTaken
      ) {
        this.refuseSlug(slug);
        return;
      }
      this.importError.set(this.describeError(error));
      this.step.set('complete');
    }
  }

  /** What went wrong, for the writer. Some errors of a browser say nothing. */
  private describeError(error: unknown): string {
    if (isStorageFull(error)) {
      return this.transloco.translate('dialogs.importProject.storageFull');
    }
    return (
      (error as Error | undefined)?.message ||
      this.transloco.translate('dialogs.importProject.nothingImported')
    );
  }

  /** Back to the address, which another device has taken in the meantime. */
  private refuseSlug(slug: string): void {
    this.refusedSlugs.add(slug);
    this.step.set('configure');
    this.validateSlugAvailability(slug);
    afterNextRender(() => this.form.slug().focusBoundControl(), {
      injector: this.injector,
    });
  }

  onBack(): void {
    if (this.step() === 'configure') {
      this.step.set('file-select');
      this.archivePreview.set(null);
      this.archiveFile.set(null);
      this.parseError.set(null);
    } else if (this.step() === 'complete' && this.importError()) {
      this.step.set('configure');
      this.importError.set(null);
    }
  }

  onCancel(): void {
    this.dialogRef.close({ success: false });
  }

  onClose(): void {
    this.dialogRef.close({
      success: !this.importError(),
      username: this.importedBy,
      slug: this.importedSlug() ?? undefined,
      error: this.importError() ?? undefined,
    });
  }

  formatDate(isoString: string): string {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return isoString;
    return date.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}
