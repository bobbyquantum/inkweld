import {
  type AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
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
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoModule } from '@jsverse/transloco';
import { type FieldSchema } from '@models/schema-types';
import { GeneratorLibraryService } from '@services/generator/generator-library.service';
import { TimeSystemLibraryService } from '@services/timeline/time-system-library.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';

export interface FieldConfigDialogData {
  field: FieldSchema;
  fieldTypes: { value: string; label: string }[];
  /** Keys of the schema's other fields, which this one's may not repeat. */
  otherFieldKeys?: string[];
}

export type FieldConfigDialogResult = Partial<FieldSchema>;

/**
 * Edits a schema field's properties (label, key, type, placeholder,
 * description, options, required, span, rows) in a dialog rather than
 * inline in the preview.
 */
@Component({
  selector: 'app-field-config-dialog',
  templateUrl: './field-config-dialog.component.html',
  styleUrls: ['./field-config-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatDialogModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatCheckboxModule,
    MatIconModule,
    MatTooltipModule,
    TranslocoModule,
  ],
})
export class FieldConfigDialogComponent implements AfterViewInit {
  private readonly dialogRef = inject(MatDialogRef<FieldConfigDialogComponent>);
  protected readonly data = inject<FieldConfigDialogData>(MAT_DIALOG_DATA);
  private readonly worldbuildingService = inject(WorldbuildingService);
  private readonly generatorLibrary = inject(GeneratorLibraryService);
  private readonly timeSystemLibrary = inject(TimeSystemLibraryService);

  // Text inputs are NOT bound with [value]: in zoneless mode a [value] binding
  // re-runs during CD and can clobber a rapid programmatic fill()/select().
  // Instead the value lives in a signal (updated on every input event) and the
  // DOM is seeded once via a deferred microtask, exactly like RenameDialog.
  protected readonly key = signal(this.data.field.key);
  protected readonly label = signal(this.data.field.label);
  protected readonly type = signal(this.data.field.type);
  protected readonly placeholder = signal(this.data.field.placeholder ?? '');
  protected readonly description = signal(this.data.field.description ?? '');
  protected readonly options = signal<string[]>(
    (this.data.field.options ?? []).map(opt =>
      typeof opt === 'string' ? opt : opt.value
    )
  );
  protected readonly required = signal(
    this.data.field.validation?.required ?? false
  );
  protected readonly span = signal(this.data.field.layout?.span ?? 12);
  protected readonly rows = signal(this.data.field.rows ?? 3);

  protected readonly targetSchemaId = signal<string>(
    this.data.field.targetSchemaId ?? ''
  );
  protected readonly multiple = signal(this.data.field.multiple ?? false);
  protected readonly generatorId = signal<string>(
    this.data.field.generatorId ?? ''
  );

  /** Generators offered for the dice button on text fields. */
  protected readonly generatorOptions = this.generatorLibrary.generators;

  /** The calendar the field had when the dialog opened. */
  protected readonly storedTimeSystemId = this.data.field.timeSystemId ?? '';
  protected readonly timeSystemId = signal<string>(this.storedTimeSystemId);
  /** Calendars offered for date fields. */
  protected readonly timeSystemOptions = this.timeSystemLibrary.systems;
  /** Name, or else id, of the field's calendar when the project lacks it. */
  protected readonly missingTimeSystem = computed(() => {
    const id = this.storedTimeSystemId;
    if (!id || this.timeSystemOptions().some(system => system.id === id)) {
      return '';
    }
    return this.timeSystemLibrary.resolveSystem(id)?.name ?? id;
  });

  protected readonly inverseLabel = signal(this.data.field.inverseLabel ?? '');

  /** Schema choices for relationship fields (target element template). */
  protected readonly schemaOptions = this.worldbuildingService.schemas;

  /** Cell indexes (0-11) for the 12-column span picker. */
  protected readonly spanCells = Array.from({ length: 12 }, (_, i) => i);

  private readonly keyInput =
    viewChild<ElementRef<HTMLInputElement>>('keyInput');
  private readonly labelInput =
    viewChild<ElementRef<HTMLInputElement>>('labelInput');
  private readonly placeholderInput =
    viewChild<ElementRef<HTMLInputElement>>('placeholderInput');
  private readonly descriptionInput =
    viewChild<ElementRef<HTMLTextAreaElement>>('descriptionInput');
  private readonly inverseLabelInput =
    viewChild<ElementRef<HTMLInputElement>>('inverseLabelInput');

  private spanDragging = false;

  ngAfterViewInit(): void {
    // Seed the DOM inputs once. Deferring to a microtask means the seed reads
    // the *current* signal value, so it can never overwrite a value the user
    // (or a test) already typed — a synchronous seed would clobber it.
    queueMicrotask(() => {
      const set = (
        ref: ElementRef<HTMLInputElement | HTMLTextAreaElement> | undefined,
        value: string
      ) => {
        const el = ref?.nativeElement;
        if (el) el.value = value;
      };
      set(this.keyInput(), this.key());
      set(this.labelInput(), this.label());
      set(this.placeholderInput(), this.placeholder());
      set(this.descriptionInput(), this.description());
      set(this.inverseLabelInput(), this.inverseLabel());

      // Seed existing option inputs (only present when the field already has
      // a select/multiselect type). New options are added empty by addOption().
      const host = this.keyInput()?.nativeElement.closest('.field-config-form');
      this.options().forEach((opt, i) => {
        const el = host?.querySelector(
          `[data-testid="fc-option-input-${i}"]`
        ) as HTMLInputElement | null;
        if (el) el.value = opt;
      });
    });
  }

  /** Whether another field already has this key, or a group of that name. */
  protected readonly keyTaken = computed(() => {
    const key = this.key().trim();
    return (this.data.otherFieldKeys ?? []).some(
      other =>
        other === key ||
        other.startsWith(`${key}.`) ||
        key.startsWith(`${other}.`)
    );
  });

  protected readonly canSave = computed(
    () => !!this.key().trim() && !!this.label().trim() && !this.keyTaken()
  );

  protected isOptionsType(): boolean {
    return this.type() === 'select' || this.type() === 'multiselect';
  }

  protected isRelationshipType(): boolean {
    return this.type() === 'relationship';
  }

  /** Only free-text fields can usefully be filled from a generator. */
  protected isGeneratorType(): boolean {
    return this.type() === 'text' || this.type() === 'textarea';
  }

  /** Set the span by clicking a grid cell (1-12). */
  protected onSpanCell(index: number): void {
    this.span.set(index + 1);
  }

  /** Begin dragging the span handle. */
  protected startSpanDrag(event: PointerEvent): void {
    this.spanDragging = true;
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  }

  /** Update the span from the pointer position over the grid. */
  protected updateSpanDrag(event: PointerEvent): void {
    if (!this.spanDragging) return;
    const el = event.currentTarget as HTMLElement | null;
    const grid = el?.closest('.span-grid') as HTMLElement | null;
    if (!grid) return;
    const rect = grid.getBoundingClientRect();
    if (rect.width === 0) return;
    const ratio = (event.clientX - rect.left) / rect.width;
    this.span.set(Math.min(12, Math.max(1, Math.round(ratio * 12))));
  }

  /** End the span drag. */
  protected endSpanDrag(event: PointerEvent): void {
    this.spanDragging = false;
    (event.currentTarget as HTMLElement).releasePointerCapture?.(
      event.pointerId
    );
  }

  protected addOption(): void {
    this.options.update(options => [...options, '']);
  }

  protected removeOption(index: number): void {
    this.options.update(options => options.filter((_, i) => i !== index));
  }

  protected updateOption(index: number, value: string): void {
    this.options.update(options =>
      options.map((opt, i) => (i === index ? value : opt))
    );
  }

  onCancel(): void {
    this.dialogRef.close();
  }

  onSave(): void {
    if (!this.canSave()) return;

    // Always stated, never omitted: the result is merged over the existing
    // field, so a key left out would keep the value the user just cleared.
    const result: Partial<FieldSchema> = {
      key: this.key().trim(),
      label: this.label().trim(),
      type: this.type(),
      layout: { span: this.clamp(this.span(), 1, 12) },
      validation: this.required() ? { required: true } : undefined,
      placeholder: this.placeholder().trim() || undefined,
      description: this.description().trim() || undefined,
    };

    if (this.isOptionsType()) {
      result.options = this.options()
        .map(opt => opt.trim())
        .filter(opt => opt.length > 0);
    }

    if (this.type() === 'textarea') {
      result.rows = this.clamp(this.rows(), 1, 20);
    }

    // Always stated, never omitted: the result is merged over the existing
    // field, so leaving the key out would keep a binding the new field type
    // cannot use and resurrect it if the field became text again.
    result.generatorId = this.isGeneratorType()
      ? this.generatorId() || undefined
      : undefined;

    // Stated for the same reason.
    result.timeSystemId =
      this.type() === 'date' ? this.timeSystemId() || undefined : undefined;

    if (this.isRelationshipType()) {
      const target = this.targetSchemaId();
      result.targetSchemaId = target || undefined;
      result.multiple = this.multiple();
      const inverse = this.inverseLabel().trim();
      result.inverseLabel = inverse || undefined;
    }

    this.dialogRef.close(result);
  }

  private clamp(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, Math.trunc(value)));
  }
}
