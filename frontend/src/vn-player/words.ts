/** The story's state in words, for the reader. */
import {
  conditionInWords,
  parseCondition,
  readConditionClauses,
  type Story,
  type StoryValue,
  type VariableChange,
  variablesIn,
} from '@inkweld/visual-novel';

import { fill, type PlayerStrings } from './types';

export class StoryWording {
  constructor(
    private readonly story: Story,
    private readonly strings: PlayerStrings
  ) {}

  /**
   * What a choice needs, such as "Charm 3". Nothing when it depends on
   * anything the reader is not shown, which would give the story away.
   */
  requirement(when: string | undefined): string | null {
    const parsed = parseCondition(when);
    if (!when || !parsed.ok) return null;
    const names = variablesIn(parsed.value);
    if (names.length === 0 || !names.every(name => this.isShown(name))) {
      return null;
    }
    const clauses = readConditionClauses(when);
    if (!clauses) return null;
    // "Charm ≥ 3" reads as a formula; games write "Charm 3".
    if (clauses.every(c => c.op === '>=' && typeof c.value === 'number')) {
      return clauses.map(c => `${this.label(c.name)} ${c.value}`).join(', ');
    }
    return conditionInWords(when, {
      nameOf: name => this.label(name),
      not: label => fill(this.strings.not, { name: label }),
    });
  }

  /** "Trust +1", "Met Juno", "Nickname: Ace" */
  change({ name, from, to }: VariableChange): string {
    const label = this.label(name);
    if (typeof to === 'boolean') {
      return to ? label : fill(this.strings.not, { name: label });
    }
    if (typeof to === 'number' && typeof from === 'number') {
      const difference = Math.round((to - from) * 100) / 100;
      return `${label} ${difference < 0 ? '−' : '+'}${Math.abs(difference)}`;
    }
    return `${label}: ${to}`;
  }

  /** What the reader is shown of the state. */
  rows(variables: Record<string, StoryValue>): [string, string][] {
    return this.story.variables
      .filter(variable => variable.shown)
      .map(({ name }) => [this.label(name), this.value(variables[name])]);
  }

  private value(value: StoryValue): string {
    if (typeof value === 'boolean') {
      return value ? this.strings.yes : this.strings.no;
    }
    return value === '' ? '–' : String(value);
  }

  private isShown(name: string): boolean {
    return !!this.story.variables.find(v => v.name === name)?.shown;
  }

  private label(name: string): string {
    return this.story.variables.find(v => v.name === name)?.label || name;
  }
}
