import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
  signal,
} from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import {
  type MatSelectChange,
  MatSelectModule,
} from '@angular/material/select';
import { TranslocoModule } from '@jsverse/transloco';

/** A model as the list shows it. */
export interface OfferedModel {
  id: string;
  name: string;
  provider: string;
}

/**
 * The drop-down list for a text model. One that isn't on it can be typed into
 * its search field: providers bring out new models faster than the built-in
 * lists can follow, and a server of one's own may have no list at all.
 */
@Component({
  selector: 'app-ai-model-select',
  imports: [
    MatDividerModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
    TranslocoModule,
  ],
  templateUrl: './ai-model-select.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './ai-model-select.component.scss',
})
export class AiModelSelectComponent {
  readonly label = input.required<string>();
  readonly searchLabel = input.required<string>();
  readonly models = input.required<OfferedModel[]>();
  /** The ID of the chosen model, empty for the default one. */
  readonly chosen = input.required<string>();
  /** The model that "Use Default" stands for, where that is known. */
  readonly defaultModel = input<{ id: string; name: string } | null>(null);
  /** Whether a model that isn't on the list is known to be missing. */
  readonly complete = input(false);
  /** What the list says while it is empty. */
  readonly emptyText = input.required<string>();
  readonly disabled = input(false);

  readonly selectionChange = output<MatSelectChange<string>>();

  protected readonly search = signal('');

  protected readonly found = computed(() => {
    const search = this.search().toLowerCase().trim();
    return this.models().filter(({ id, name, provider }) =>
      [name, id, provider].some(text => text.toLowerCase().includes(search))
    );
  });

  /** The ID in the search field, when it isn't on the list. */
  protected readonly typed = computed(() =>
    this.unlessListed(this.search().trim())
  );

  /** The chosen model when the list doesn't hold it: typed by hand, or withdrawn since. */
  protected readonly unlisted = computed(() =>
    this.unlessListed(this.chosen())
  );

  protected isMissing(id: string): boolean {
    return this.complete() && this.unlessListed(id) !== '';
  }

  private unlessListed(id: string): string {
    return this.models().some(model => model.id === id) ? '' : id;
  }
}
