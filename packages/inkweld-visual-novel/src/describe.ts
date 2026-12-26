/**
 * Conditions and state changes in words, for people who did not write them.
 * `nameOf` gives a variable's label. Anything too rich for rows is shown as
 * it was typed.
 */
import {
  type ConditionClause,
  type EffectClause,
  readConditionClauses,
  readEffectClauses,
} from './clauses';
import type { StoryValue } from './expression';

const COMPARISONS: Record<ConditionClause['op'], string> = {
  '==': '=',
  '!=': '≠',
  '>=': '≥',
  '<=': '≤',
  '>': '>',
  '<': '<',
};

function valueInWords(value: StoryValue): string {
  return typeof value === 'string' ? `“${value}”` : String(value);
}

function clauseInWords({ name, op, value }: ConditionClause, words: StoryWords): string {
  const label = words.nameOf(name);
  if (typeof value === 'boolean' && (op === '==' || op === '!=')) {
    return value === (op === '==') ? label : words.not(label);
  }
  return `${label} ${COMPARISONS[op]} ${valueInWords(value)}`;
}

function changeInWords({ name, op, value }: EffectClause, words: StoryWords): string {
  const label = words.nameOf(name);
  if (op === '=') {
    if (typeof value === 'boolean') return value ? label : words.not(label);
    return `${label} = ${valueInWords(value)}`;
  }
  if (typeof value !== 'number') return `${label} ${op} ${valueInWords(value)}`;
  const amount = op === '+=' ? value : -value;
  return `${label} ${amount < 0 ? '−' : '+'}${Math.abs(amount)}`;
}

export interface StoryWords {
  nameOf(variable: string): string;
  /** "not met Juno" */
  not(label: string): string;
}

export function conditionInWords(source: string, words: StoryWords): string {
  const clauses = readConditionClauses(source);
  return clauses?.map((clause) => clauseInWords(clause, words)).join(', ') ?? source.trim();
}

export function effectsInWords(source: string, words: StoryWords): string {
  const clauses = readEffectClauses(source);
  return clauses?.map((clause) => changeInWords(clause, words)).join(', ') ?? source.trim();
}
