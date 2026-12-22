import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  type ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import {
  type AssignOperator,
  type ClauseOperator,
  coerceValue,
  type ConditionClause,
  type EffectClause,
  type NovelVariable,
  parseCondition,
  parseEffects,
  readConditionClauses,
  readEffectClauses,
  type VariableType,
  writeConditionClauses,
  writeEffectClauses,
} from '@inkweld/visual-novel';
import { TranslocoModule } from '@jsverse/transloco';
import { StoryEditorService } from '@services/visual-novel/story-editor.service';

export type ClauseFieldsMode = 'condition' | 'effects';

type Clause = ConditionClause | EffectClause;

/** One row of the form. */
interface ClauseRow {
  clause: Clause;
  type: VariableType;
  /** Not in the novel's state (any more). */
  unknown: boolean;
}

const OPERATORS: Record<
  ClauseFieldsMode,
  Record<VariableType, readonly (ClauseOperator | AssignOperator)[]>
> = {
  condition: {
    number: ['>=', '<=', '==', '!=', '>', '<'],
    text: ['==', '!='],
    flag: ['=='],
  },
  effects: {
    number: ['+=', '-=', '='],
    text: ['='],
    flag: ['='],
  },
};

const NEW_VARIABLE = '+new';

/**
 * Edits a condition or a list of state changes as rows of variable,
 * comparison and value. Whatever can't be shown as rows, or for writers who
 * prefer it, is edited as text.
 */
@Component({
  selector: 'app-clause-fields',
  templateUrl: './clause-fields.component.html',
  styleUrl: './clause-fields.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslocoModule],
})
export class ClauseFieldsComponent {
  private readonly story = inject(StoryEditorService);

  readonly mode = input.required<ClauseFieldsMode>();
  readonly value = input<string | null>(null);
  readonly changed = output<string>();

  protected readonly newVariable = NEW_VARIABLE;
  protected readonly variables = this.story.variables;

  /** The text as last sent or received, kept so typing is not reformatted. */
  protected readonly source = signal('');
  protected readonly asText = signal(false);
  /** Index of the row waiting for a new variable; `rows().length` for a new row. */
  protected readonly naming = signal<number | null>(null);
  protected readonly newName = signal('');
  protected readonly newType = signal<VariableType>('flag');
  private readonly newNameInput =
    viewChild<ElementRef<HTMLInputElement>>('newNameInput');

  constructor() {
    effect(() => {
      const value = this.value() ?? '';
      untracked(() => {
        // What was sent is trimmed; keep the space the writer has typed.
        if (value === this.source().trim()) return;
        this.source.set(value);
        this.naming.set(null);
      });
    });
    effect(() => this.newNameInput()?.nativeElement.focus());
  }

  private readonly clauses = computed<Clause[] | null>(() =>
    this.mode() === 'condition'
      ? readConditionClauses(this.source())
      : readEffectClauses(this.source())
  );

  /** Null when it takes more than rows to show. */
  protected readonly rows = computed<ClauseRow[] | null>(
    () =>
      this.clauses()?.map(clause => {
        const variable = this.variables().find(v => v.name === clause.name);
        return {
          clause,
          type: variable?.type ?? typeOfValue(clause.value),
          unknown: !variable,
        };
      }) ?? null
  );

  protected readonly showsText = computed(() => this.asText() || !this.rows());

  protected readonly problem = computed(() => {
    const source = this.source();
    const parsed =
      this.mode() === 'condition'
        ? parseCondition(source)
        : parseEffects(source);
    return !parsed.ok;
  });

  protected operators(
    type: VariableType
  ): readonly (ClauseOperator | AssignOperator)[] {
    return OPERATORS[this.mode()][type];
  }

  protected labelOf(variable: NovelVariable): string {
    return variable.label || variable.name;
  }

  protected addRow(): void {
    const first = this.variables()[0];
    if (!first) {
      this.startNaming(this.rows()?.length ?? 0);
      return;
    }
    this.write([...(this.clauses() ?? []), this.blankClause(first)]);
  }

  protected removeRow(index: number): void {
    this.write((this.clauses() ?? []).filter((_, i) => i !== index));
  }

  protected pickVariable(index: number, select: HTMLSelectElement): void {
    const name = select.value;
    if (name === NEW_VARIABLE) {
      // The row keeps its variable until there is a new one.
      select.value = this.clauses()?.[index]?.name ?? '';
      this.startNaming(index);
      return;
    }
    const variable = this.variables().find(v => v.name === name);
    if (variable) this.replace(index, this.blankClause(variable));
  }

  protected pickOperator(index: number, op: string): void {
    const clause = this.clauses()?.[index];
    if (clause) this.replace(index, { ...clause, op } as Clause);
  }

  protected setValue(index: number, value: string, type: VariableType): void {
    const clause = this.clauses()?.[index];
    if (clause)
      this.replace(index, { ...clause, value: coerceValue(value, type) });
  }

  protected setText(text: string): void {
    // Stay with the text, even once it could be shown as rows.
    this.asText.set(true);
    this.source.set(text);
    this.changed.emit(text.trim());
  }

  protected startNaming(index: number): void {
    this.newName.set('');
    this.newType.set(this.mode() === 'effects' ? 'flag' : 'number');
    this.naming.set(index);
  }

  protected createVariable(): void {
    const index = this.naming();
    if (index === null || !this.newName().trim()) return;
    const variable = this.story.addVariable(this.newName(), this.newType());
    this.naming.set(null);
    if (!variable) return;
    const clauses = [...(this.clauses() ?? [])];
    clauses[index] = this.blankClause(variable);
    this.write(clauses);
  }

  private blankClause({ name, type }: NovelVariable): Clause {
    const value = { number: 1, flag: true, text: '' }[type];
    const op = OPERATORS[this.mode()][type][0];
    return { name, op, value };
  }

  private replace(index: number, clause: Clause): void {
    this.write(
      (this.clauses() ?? []).map((c, i) => (i === index ? clause : c))
    );
  }

  private write(clauses: Clause[]): void {
    const text =
      this.mode() === 'condition'
        ? writeConditionClauses(clauses as ConditionClause[])
        : writeEffectClauses(clauses as EffectClause[]);
    this.source.set(text);
    this.changed.emit(text);
  }
}

function typeOfValue(value: Clause['value']): VariableType {
  if (typeof value === 'number') return 'number';
  return typeof value === 'boolean' ? 'flag' : 'text';
}
