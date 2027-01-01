import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import {
  MatAutocompleteModule,
  type MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatListModule } from '@angular/material/list';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule } from '@jsverse/transloco';
import { type RelationshipTypeDefinition } from '@models/element-ref.model';
import { ProjectStateService } from '@services/project/project-state.service';
import { RelationshipService } from '@services/relationship';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { elementIcon } from '@utils/element-icon';

import { type Element, ElementType } from '../../../api-client';

/**
 * Data passed to the dialog
 */
export interface AddRelationshipDialogData {
  /** The source element (the element we're adding relationships FROM) */
  sourceElementId: string;
  /** The source element's schema type (e.g., 'CHARACTER', 'LOCATION') */
  sourceSchemaType?: string;
  /** Optional pre-selected relationship type */
  preselectedTypeId?: string;
}

/**
 * Result returned from the dialog
 */
export interface AddRelationshipDialogResult {
  /** The selected relationship type */
  relationshipTypeId: string;
  /** The target element ID */
  targetElementId: string;
  /** Optional note for the relationship */
  note?: string;
}

interface AddRelationshipFormValue {
  elementSearch: string;
  note: string;
}

/**
 * Dialog for adding a new relationship to an element.
 *
 * Flow:
 * 1. Select relationship type from available types
 * 2. Search and select target element
 * 3. Optionally add a note
 * 4. Create the relationship
 */
@Component({
  selector: 'app-add-relationship-dialog',
  imports: [
    TooltipAriaLabelDirective,
    FormField,
    MatAutocompleteModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatListModule,
    MatSelectModule,
    MatTooltipModule,
    TranslocoModule,
  ],
  templateUrl: './add-relationship-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './add-relationship-dialog.component.scss',
})
export class AddRelationshipDialogComponent implements OnInit {
  private readonly dialogRef = inject(
    MatDialogRef<AddRelationshipDialogComponent>
  );
  private readonly data = inject<AddRelationshipDialogData>(MAT_DIALOG_DATA);
  private readonly projectState = inject(ProjectStateService);
  private readonly relationshipService = inject(RelationshipService);
  private readonly worldbuildingService = inject(WorldbuildingService);

  readonly model = signal<AddRelationshipFormValue>({
    elementSearch: '',
    note: '',
  });

  readonly form = form(this.model, () => {});

  /** Selected relationship type */
  selectedTypeId = signal<string | null>(null);

  /** Selected target element */
  selectedElement = signal<Element | null>(null);

  /** All available relationship types */
  availableTypes = computed(() => {
    const allTypes = this.relationshipService.allTypes();
    const sourceSchema = this.data.sourceSchemaType;

    // Filter types that allow the source schema
    return allTypes.filter(type => {
      // If no allowed schemas specified, allow all
      if (!type.sourceEndpoint?.allowedSchemas?.length) {
        return true;
      }
      // Check if source schema is allowed
      return (
        !sourceSchema ||
        type.sourceEndpoint.allowedSchemas.includes(sourceSchema)
      );
    });
  });

  /** Selected relationship type definition */
  selectedType = computed(() => {
    const typeId = this.selectedTypeId();
    if (!typeId) return null;
    return this.availableTypes().find(t => t.id === typeId) || null;
  });

  /** All elements in the project (for selection) */
  private readonly allElements = computed(() => {
    return this.projectState.elements();
  });

  /** Filtered elements based on search and type constraints */
  filteredElements = computed(() => {
    const elements = this.allElements();
    const query = this.form.elementSearch().value().trim().toLowerCase();
    const selectedType = this.selectedType();
    const sourceId = this.data.sourceElementId;

    return elements.filter(element => {
      // Don't show the source element itself
      if (element.id === sourceId) return false;

      // Filter by search query
      if (query && !element.name.toLowerCase().includes(query)) {
        return false;
      }

      // Filter by allowed target schemas
      if (selectedType?.targetEndpoint?.allowedSchemas?.length) {
        const elementSchema = this.getElementSchema(element);
        if (
          !selectedType.targetEndpoint.allowedSchemas.includes(elementSchema)
        ) {
          return false;
        }
      }

      // Leave out targets that already have as many of this type as the
      // type allows (e.g. a character with two Parents)
      if (
        selectedType &&
        this.relationshipService.isTargetFull(element.id, selectedType.id)
      ) {
        return false;
      }

      return true;
    });
  });

  /** Whether the form is valid and can be submitted */
  canSubmit = computed(() => {
    return !!this.selectedTypeId() && !!this.selectedElement();
  });

  ngOnInit(): void {
    // Pre-select type if provided
    if (this.data.preselectedTypeId) {
      this.selectedTypeId.set(this.data.preselectedTypeId);
    }
  }

  /**
   * Get the schema ID for an element.
   * For WORLDBUILDING elements, returns the schemaId.
   * For other elements, returns the element type.
   */
  getElementSchema(element: Element): string {
    if (element.type === ElementType.Worldbuilding && element.schemaId) {
      return element.schemaId;
    }
    return element.type;
  }

  /**
   * Get icon for an element
   */
  getElementIcon(element: Element): string {
    const schema = element.schemaId
      ? this.worldbuildingService.getSchema(element.schemaId)
      : null;
    return elementIcon(element, schema?.icon);
  }

  /**
   * Get icon for a relationship type
   */
  getTypeIcon(type: RelationshipTypeDefinition): string {
    return type.icon || 'link';
  }

  /**
   * Handle relationship type selection
   */
  onTypeSelected(typeId: string): void {
    this.selectedTypeId.set(typeId);
    // Clear selected element when type changes (constraints may have changed)
    this.selectedElement.set(null);
    this.form.elementSearch().value.set('');
  }

  /**
   * Handle element selection from autocomplete
   */
  onElementSelected(event: MatAutocompleteSelectedEvent): void {
    const element = event.option.value as Element;
    this.selectedElement.set(element);
  }

  /**
   * Display function for autocomplete
   */
  displayElement(element: Element | null): string {
    return element?.name || '';
  }

  /**
   * Clear the selected element
   */
  clearSelectedElement(): void {
    this.selectedElement.set(null);
    this.form.elementSearch().value.set('');
  }

  /**
   * Submit the dialog and create the relationship
   */
  submit(): void {
    const typeId = this.selectedTypeId();
    const element = this.selectedElement();

    if (!typeId || !element) return;

    // The target may have filled up since it was picked (another device
    // added a link): drop the choice so another target can be picked.
    if (this.relationshipService.isTargetFull(element.id, typeId)) {
      this.clearSelectedElement();
      return;
    }

    const result: AddRelationshipDialogResult = {
      relationshipTypeId: typeId,
      targetElementId: element.id,
      note: this.form.note().value() || undefined,
    };

    this.dialogRef.close(result);
  }

  /**
   * Cancel and close the dialog
   */
  cancel(): void {
    this.dialogRef.close(null);
  }
}
