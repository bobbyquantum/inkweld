import { ENTER } from '@angular/cdk/keycodes';
import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  EventEmitter,
  inject,
  input,
  Output,
  signal,
  viewChild,
} from '@angular/core';
import {
  MatAutocompleteModule,
  type MatAutocompleteSelectedEvent,
  MatAutocompleteTrigger,
} from '@angular/material/autocomplete';
import {
  type MatChipInputEvent,
  MatChipsModule,
} from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoModule } from '@jsverse/transloco';
import { type ResolvedTag, type TagDefinition } from '@models/tag.model';
import { TagService } from '@services/tag/tag.service';
import { contrastText } from '@utils/color';

/**
 * Autocomplete option value type
 */
type TagAutocompleteValue = TagDefinition | { name: string; isNew: true };

/**
 * Chip list for displaying and editing tags on an element.
 * Supports:
 * - Displaying current tags as colored chips
 * - Autocomplete search for adding tags
 * - Creating new custom tags inline
 * - Removing tags
 */
@Component({
  selector: 'app-tag-chip-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule,
    MatChipsModule,
    MatFormFieldModule,
    MatInputModule,
    MatIconModule,
    MatAutocompleteModule,
    MatTooltipModule,
    TranslocoModule,
  ],
  templateUrl: './tag-chip-list.component.html',
  styleUrls: ['./tag-chip-list.component.scss'],
})
export class TagChipListComponent {
  private readonly tagService = inject(TagService);

  /** Element ID to manage tags for */
  elementId = input.required<string>();

  /** Label for the form field */
  label = input<string>('Tags');

  /** Hint text below the field */
  hint = input<string>('');

  /** Whether the field is read-only */
  readonly = input<boolean>(false);

  /** Whether to use compact styling */
  compact = input<boolean>(false);

  /** Whether to allow creating custom tags inline */
  allowCustomTags = input<boolean>(true);

  /** Emitted when tags change */
  @Output() tagsChanged = new EventEmitter<ResolvedTag[]>();

  private readonly tagInput =
    viewChild<ElementRef<HTMLInputElement>>('tagInput');
  private readonly autocomplete = viewChild(MatAutocompleteTrigger);

  protected readonly contrastText = contrastText;

  /** Current input value for autocomplete */
  tagInputValue = signal('');

  /** Enter adds the typed tag; see {@link onKeydown} for the comma. */
  readonly separatorKeyCodes = [ENTER] as const;

  /** Resolved tags for the current element */
  readonly resolvedTags = computed(() => {
    const elementId = this.elementId();
    if (!elementId) return [];
    return this.tagService.getResolvedTagsForElement(elementId);
  });

  /** Tags available for adding (not already on the element) */
  readonly availableTags = computed(() => {
    const elementId = this.elementId();
    if (!elementId) return [];
    return this.tagService.getAvailableTagsForElement(elementId);
  });

  /** Filtered tags based on input */
  readonly filteredTags = computed(() => {
    const available = this.availableTags();
    const query = this.tagInputValue().trim().toLowerCase();
    if (!query) return available;
    return available.filter(t => t.name.toLowerCase().includes(query));
  });

  /** The typed name when it would make a new tag, otherwise empty. */
  readonly newTagName = computed(() => {
    const name = this.tagInputValue().trim();
    return this.allowCustomTags() && !this.findTag(name) ? name : '';
  });

  /**
   * Add a tag from autocomplete selection
   */
  selectTag(event: MatAutocompleteSelectedEvent): void {
    const value = event.option.value as TagAutocompleteValue;

    if ('isNew' in value && value.isNew) {
      // Create a new custom tag
      this.createAndAddTag(value.name);
    } else {
      // Add existing tag
      const tag = value as TagDefinition;
      this.tagService.addTag(this.elementId(), tag.id);
    }

    this.clearInput();
    this.emitChange();
  }

  /**
   * A comma adds what was typed, even with a suggestion highlighted: only
   * Enter picks the suggestion.
   */
  protected onKeydown(event: KeyboardEvent): void {
    if (event.key !== ',' || event.isComposing) return;
    event.preventDefault();
    this.addTypedTag(this.tagInput()?.nativeElement.value ?? '');
  }

  /** Add a tag from manual input (Enter) */
  addTagFromInput(event: MatChipInputEvent): void {
    // Enter on a highlighted suggestion picks it, which adds that tag.
    if (this.autocomplete()?.activeOption) return;
    if (!event.value?.trim()) return;
    this.addTypedTag(event.value);
    event.chipInput.clear();
  }

  private addTypedTag(typed: string): void {
    const value = typed.trim();
    if (!value) return;

    const existing = this.findTag(value);
    if (existing) {
      const canAdd = this.availableTags().some(t => t.id === existing.id);
      if (canAdd) this.tagService.addTag(this.elementId(), existing.id);
    } else if (this.allowCustomTags()) {
      this.createAndAddTag(value);
    }

    this.clearInput();
    this.emitChange();
  }

  /** The project's tag of that name, whether or not the element has it. */
  private findTag(name: string): TagDefinition | undefined {
    const wanted = name.toLowerCase();
    return this.tagService
      .allTags()
      .find(t => t.name.trim().toLowerCase() === wanted);
  }

  /** Empty the box, which the autocomplete fills with the picked option. */
  private clearInput(): void {
    this.tagInputValue.set('');
    const input = this.tagInput()?.nativeElement;
    if (input) input.value = '';
  }

  /**
   * Remove a tag from the element
   */
  removeTag(tag: ResolvedTag): void {
    if (this.readonly()) return;
    this.tagService.removeTag(this.elementId(), tag.definition.id);
    this.emitChange();
  }

  /**
   * Create a new custom tag and add it to the element
   */
  private createAndAddTag(name: string): void {
    const newTag = this.tagService.createCustomTag({
      name,
      icon: 'label',
      color: '#607D8B', // Blue grey
      description: '',
    });
    this.tagService.addTag(this.elementId(), newTag.id);
  }

  /**
   * Emit tag change event
   */
  private emitChange(): void {
    this.tagsChanged.emit(this.resolvedTags());
  }
}
