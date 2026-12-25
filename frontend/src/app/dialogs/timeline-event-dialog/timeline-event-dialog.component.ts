import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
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
import { MatCheckboxModule } from '@angular/material/checkbox';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TimePointInputComponent } from '@components/date-picker/time-point-input/time-point-input.component';
import { TimelineColorPickerComponent } from '@components/timeline-color-picker/timeline-color-picker.component';
import { ElementType } from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import type { TimePoint, TimeSystem } from '@models/time-system';
import type { TimelineEvent, TimelineTrack } from '@models/timeline.model';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { ProjectStateService } from '@services/project/project-state.service';

import {
  dateRangeError,
  seedUnits,
  unitRangeProblem,
  unitsToTimePoint,
} from '../timeline-units';

export interface TimelineEventDialogData {
  /** Existing event for editing, or `null` to create a new one. */
  event: TimelineEvent | null;
  tracks: TimelineTrack[];
  system: TimeSystem;
  /** Prefilled track id for new events. */
  defaultTrackId?: string;
  /** Prefilled date for new events. */
  defaultStart?: TimePoint;
  /** Show the complete event without allowing project changes. */
  readOnly?: boolean;
}

export type TimelineEventDialogResult =
  { kind: 'save'; event: TimelineEvent } | { kind: 'delete'; eventId: string };

interface TimelineEventFormValue {
  title: string;
  trackId: string;
  startUnits: string[];
  ranged: boolean;
  endUnits: string[];
  description: string;
  /** Empty to use the track's colour. */
  color: string;
  /** Empty when the event isn't about an element. */
  linkedElementId: string;
}

@Component({
  selector: 'app-timeline-event-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormField,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    TimelineColorPickerComponent,
    TimePointInputComponent,
    TranslocoModule,
  ],
  templateUrl: './timeline-event-dialog.component.html',
  styleUrls: ['./timeline-event-dialog.component.scss'],
})
export class TimelineEventDialogComponent {
  protected readonly data = inject<TimelineEventDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef =
    inject<
      MatDialogRef<TimelineEventDialogComponent, TimelineEventDialogResult>
    >(MatDialogRef);

  private readonly dialogs = inject(DialogGatewayService);
  private readonly projectState = inject(ProjectStateService);
  private readonly transloco = inject(TranslocoService);

  readonly model = signal<TimelineEventFormValue>({
    title: this.data.event?.title ?? '',
    trackId:
      this.data.event?.trackId ??
      this.data.defaultTrackId ??
      this.data.tracks[0]?.id ??
      '',
    startUnits: seedUnits(
      this.data.system,
      this.data.event?.start ?? this.data.defaultStart
    ),
    ranged: !!this.data.event?.end,
    endUnits: seedUnits(
      this.data.system,
      this.data.event?.end ?? this.data.event?.start ?? this.data.defaultStart
    ),
    description: this.data.event?.description ?? '',
    color: this.data.event?.color ?? '',
    linkedElementId: this.data.event?.linkedElementId ?? '',
  });

  readonly form = form(this.model, schemaPath => {
    disabled(schemaPath, () => !!this.data.readOnly);
    required(schemaPath.title, { message: 'Title is required' });
    required(schemaPath.trackId, { message: 'Track is required' });

    validate(schemaPath, ({ value }) => {
      const { startUnits, endUnits, ranged } = value();
      const kind = dateRangeError(
        startUnits,
        ranged ? endUnits : null,
        this.data.system
      );
      return kind ? { kind } : null;
    });
  });

  /** What to say about the dates, unless a date box already says it. */
  protected readonly dateError = computed(() => {
    const { startUnits, endUnits, ranged } = this.model();
    const system = this.data.system;
    if (
      unitRangeProblem(startUnits, system) ||
      (ranged && unitRangeProblem(endUnits, system))
    ) {
      return null;
    }
    return dateRangeError(startUnits, ranged ? endUnits : null, system);
  });

  protected readonly trackColor = computed(
    () =>
      this.data.tracks.find(track => track.id === this.model().trackId)
        ?.color ?? ''
  );

  protected readonly linkedElement = computed(() => {
    const id = this.model().linkedElementId;
    return this.projectState.elements().find(element => element.id === id);
  });

  /**
   * Auto-build finds the events it made by their element, so theirs can't
   * be changed.
   */
  protected readonly linkLocked =
    !!this.data.readOnly || this.data.event?.source === 'auto';

  protected setUnits(key: 'startUnits' | 'endUnits', units: string[]): void {
    this.model.update(m => ({ ...m, [key]: units }));
  }

  protected setColor(color: string): void {
    this.model.update(m => ({ ...m, color }));
  }

  /** An end switched on starts out where the event does, not years before. */
  protected setRanged(ranged: boolean): void {
    this.model.update(m => {
      const error = dateRangeError(m.startUnits, m.endUnits, this.data.system);
      return {
        ...m,
        ranged,
        endUnits:
          ranged && error === 'endBeforeStart' ? m.startUnits : m.endUnits,
      };
    });
  }

  protected async onChooseElement(): Promise<void> {
    const result = await this.dialogs.openElementPickerDialog({
      title: this.transloco.translate('timeline.eventDialog.chooseElement'),
      maxSelections: 1,
      excludeTypes: [ElementType.Folder],
    });
    const element = result?.elements[0];
    if (element) {
      this.model.update(m => ({ ...m, linkedElementId: element.id }));
    }
  }

  protected onUnlinkElement(): void {
    this.model.update(m => ({ ...m, linkedElementId: '' }));
  }

  protected onCancel(): void {
    this.dialogRef.close();
  }

  protected onDelete(): void {
    if (!this.data.event) return;
    this.dialogRef.close({ kind: 'delete', eventId: this.data.event.id });
  }

  protected onSave(): void {
    if (this.form().invalid()) return;
    const raw = this.model();
    const trimmedTitle = raw.title.trim();

    if (trimmedTitle === '') {
      // Signal forms doesn't support setErrors; mark touched to show required
      this.form.title().markAsTouched();
      return;
    }

    const { system } = this.data;
    const start = unitsToTimePoint(raw.startUnits, system);
    const end = raw.ranged ? unitsToTimePoint(raw.endUnits, system) : null;
    if (!start) return;

    const base: TimelineEvent = {
      id: this.data.event?.id ?? '',
      trackId: raw.trackId,
      title: trimmedTitle,
      start,
      ...(end ? { end } : {}),
      ...(raw.description.trim().length > 0
        ? { description: raw.description.trim() }
        : {}),
      ...(raw.linkedElementId ? { linkedElementId: raw.linkedElementId } : {}),
      ...(raw.color ? { color: raw.color } : {}),
    };

    this.dialogRef.close({ kind: 'save', event: base });
  }
}
