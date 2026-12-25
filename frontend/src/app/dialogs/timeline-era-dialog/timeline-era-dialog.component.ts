import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnDestroy,
  type OnInit,
  signal,
} from '@angular/core';
import {
  disabled,
  form,
  FormField,
  required,
  validate,
} from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TimePointInputComponent } from '@components/date-picker/time-point-input/time-point-input.component';
import { createMediaUrl, extractMediaId } from '@components/image-paste';
import { TimelineColorPickerComponent } from '@components/timeline-color-picker/timeline-color-picker.component';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import type { TimePoint, TimeSystem } from '@models/time-system';
import type { TimelineEra } from '@models/timeline.model';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { LocalStorageService } from '@services/local/local-storage.service';

import {
  dateRangeError,
  seedUnits,
  unitRangeProblem,
  unitsToTimePoint,
} from '../timeline-units';

export interface TimelineEraDialogData {
  /** Existing era for editing, or `null` to create a new one. */
  era: TimelineEra | null;
  system: TimeSystem;
  /** Seed range for new eras (shown as start/end defaults). */
  defaultStart?: TimePoint;
  defaultEnd?: TimePoint;
  defaultColor?: string;
  /** Project owner; required for the media-library background picker. */
  username?: string;
  /** Project slug; required for the media-library background picker. */
  slug?: string;
  /** Show the complete era without allowing project changes. */
  readOnly?: boolean;
}

export type TimelineEraDialogResult =
  { kind: 'save'; era: TimelineEra } | { kind: 'delete'; eraId: string };

interface TimelineEraFormValue {
  name: string;
  startUnits: string[];
  endUnits: string[];
  color: string;
  /** `media:` URL of the background image, or empty for none. */
  imageUrl: string;
}

@Component({
  selector: 'app-timeline-era-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormField,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    TimelineColorPickerComponent,
    TimePointInputComponent,
    TranslocoModule,
  ],
  templateUrl: './timeline-era-dialog.component.html',
  styleUrls: ['./timeline-era-dialog.component.scss'],
})
export class TimelineEraDialogComponent implements OnInit, OnDestroy {
  protected readonly data = inject<TimelineEraDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef =
    inject<MatDialogRef<TimelineEraDialogComponent, TimelineEraDialogResult>>(
      MatDialogRef
    );
  private readonly dialogs = inject(DialogGatewayService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly transloco = inject(TranslocoService);

  readonly model = signal<TimelineEraFormValue>({
    name: this.data.era?.name ?? '',
    startUnits: seedUnits(
      this.data.system,
      this.data.era?.start ?? this.data.defaultStart
    ),
    endUnits: seedUnits(
      this.data.system,
      this.data.era?.end ?? this.data.defaultEnd
    ),
    color: this.data.era?.color ?? this.data.defaultColor ?? '',
    imageUrl: this.data.era?.imageUrl ?? '',
  });

  /**
   * Preview of the selected background image. Holds `blob:` URLs, which
   * Angular's image-source sanitizer accepts without bypassing security.
   * Object URLs created by this dialog are tracked and revoked on destroy;
   * URLs handed back by {@link LocalStorageService.getMediaUrl} belong to
   * its shared cache and are intentionally never revoked here.
   */
  protected readonly imagePreview = signal<string | null>(null);
  private previewObjectUrl: string | null = null;

  readonly form = form(this.model, schemaPath => {
    disabled(schemaPath, () => !!this.data.readOnly);
    required(schemaPath.name, { message: 'Name is required' });
    required(schemaPath.color, { message: 'Color is required' });
    validate(schemaPath, ({ value }) => {
      const { startUnits, endUnits } = value();
      const kind = dateRangeError(startUnits, endUnits, this.data.system);
      return kind ? { kind } : null;
    });
  });

  /** What to say about the dates, unless a date box already says it. */
  protected readonly dateError = computed(() => {
    const { startUnits, endUnits } = this.model();
    const system = this.data.system;
    if (
      unitRangeProblem(startUnits, system) ||
      unitRangeProblem(endUnits, system)
    ) {
      return null;
    }
    return dateRangeError(startUnits, endUnits, system);
  });

  ngOnInit(): void {
    void this.loadExistingImagePreview();
  }

  ngOnDestroy(): void {
    this.revokePreviewUrl();
  }

  /** Project key ("username/slug") used for media lookups, or null. */
  private get projectKey(): string | null {
    const { username, slug } = this.data;
    return username && slug ? `${username}/${slug}` : null;
  }

  /** Resolve the stored `media:` URL of an edited era into a preview. */
  private async loadExistingImagePreview(): Promise<void> {
    const imageUrl = this.data.era?.imageUrl;
    if (!imageUrl) return;
    const projectKey = this.projectKey;
    const mediaId = extractMediaId(imageUrl);
    if (!projectKey || !mediaId) return;
    try {
      const url = await this.localStorage.getMediaUrl(projectKey, mediaId);
      if (url && this.model().imageUrl === imageUrl) {
        // Shared cache URL — owned by LocalStorageService, never revoked here.
        this.imagePreview.set(url);
      }
    } catch {
      // Preview is cosmetic; a missing blob must not break the dialog.
    }
  }

  /** Open the media library and use the picked image as background. */
  protected async onChooseImage(): Promise<void> {
    const projectKey = this.projectKey;
    if (!projectKey || !this.data.username || !this.data.slug) return;
    const result = await this.dialogs.openMediaSelectorDialog({
      username: this.data.username,
      slug: this.data.slug,
      filterType: 'image',
      title: this.transloco.translate('timeline.eraDialog.chooseImageTitle'),
    });
    if (!result?.blob || !result.selected) return;
    const selected = result.selected;
    this.revokePreviewUrl();
    const objectUrl = URL.createObjectURL(result.blob);
    this.previewObjectUrl = objectUrl;
    this.imagePreview.set(objectUrl);
    this.model.update(m => ({
      ...m,
      imageUrl: createMediaUrl(selected.mediaId),
    }));
  }

  /** Clear the background image selection. */
  protected onRemoveImage(): void {
    this.revokePreviewUrl();
    this.imagePreview.set(null);
    this.model.update(m => ({ ...m, imageUrl: '' }));
  }

  private revokePreviewUrl(): void {
    if (this.previewObjectUrl) {
      URL.revokeObjectURL(this.previewObjectUrl);
      this.previewObjectUrl = null;
    }
  }

  protected setUnits(key: 'startUnits' | 'endUnits', units: string[]): void {
    this.model.update(m => ({ ...m, [key]: units }));
  }

  protected setColor(color: string): void {
    this.model.update(m => ({ ...m, color }));
  }

  protected onCancel(): void {
    this.dialogRef.close();
  }

  protected onDelete(): void {
    if (!this.data.era) return;
    this.dialogRef.close({ kind: 'delete', eraId: this.data.era.id });
  }

  protected onSave(): void {
    if (this.form().invalid()) return;
    const raw = this.model();
    const trimmedName = raw.name.trim();
    const trimmedColor = raw.color.trim();

    if (trimmedName === '') return;
    if (trimmedColor === '') return;

    const start = unitsToTimePoint(raw.startUnits, this.data.system);
    const end = unitsToTimePoint(raw.endUnits, this.data.system);
    if (!start || !end) return;

    const trimmedImageUrl = raw.imageUrl.trim();
    const era: TimelineEra = {
      id: this.data.era?.id ?? '',
      name: trimmedName,
      start,
      end,
      color: trimmedColor,
      ...(trimmedImageUrl ? { imageUrl: trimmedImageUrl } : {}),
    };

    this.dialogRef.close({ kind: 'save', era });
  }
}
