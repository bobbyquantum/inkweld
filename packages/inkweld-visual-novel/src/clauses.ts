/**
 * Conditions and state changes as rows of a form.
 *
 * Most conditions are a few comparisons joined by "and", which the designer
 * edits as rows (variable, comparison, value). These functions go between
 * that form and the text stored in the document. Anything richer has no rows
 * and is edited as text.
 */
import {
  type AssignOperator,
  type BinaryOperator,
  type Expression,
  formatValue,
  parseCondition,
  parseEffects,
  type StoryValue,
} from './expression';

export type ClauseOperator = '==' | '!=' | '>=' | '<=' | '>' | '<';

export interface ConditionClause {
  name: string;
  op: ClauseOperator;
  value: StoryValue;
}

export interface EffectClause {
  name: string;
  op: AssignOperator;
  value: StoryValue;
}

const CLAUSE_OPERATORS = new Set<BinaryOperator>(['==', '!=', '>=', '<=', '>', '<']);

function literal(expression: Expression): StoryValue | null {
  if (expression.type === 'value') return expression.value;
  if (expression.type === 'unary' && expression.op === '-' && expression.arg.type === 'value') {
    return typeof expression.arg.value === 'number' ? -expression.arg.value : null;
  }
  return null;
}

function toClause(expression: Expression): ConditionClause | null {
  if (expression.type === 'variable') return { name: expression.name, op: '==', value: true };
  if (expression.type === 'unary' && expression.op === 'not') {
    return expression.arg.type === 'variable'
      ? { name: expression.arg.name, op: '==', value: false }
      : null;
  }
  if (expression.type !== 'binary' || !CLAUSE_OPERATORS.has(expression.op)) return null;
  const value = literal(expression.right);
  if (expression.left.type !== 'variable' || value === null) return null;
  const { name } = expression.left;
  // "is not yes" is "no": the form of a yes or no shows only the value.
  if (typeof value === 'boolean' && expression.op === '!=')
    return { name, op: '==', value: !value };
  return { name, op: expression.op as ClauseOperator, value };
}

/** The rows of a parsed condition, or `null` when it needs text. */
export function clausesOf(expression: Expression | null): ConditionClause[] | null {
  if (!expression) return [];
  if (expression.type === 'binary' && expression.op === 'and') {
    const left = clausesOf(expression.left);
    const right = clausesOf(expression.right);
    return left && right ? [...left, ...right] : null;
  }
  const clause = toClause(expression);
  return clause ? [clause] : null;
}

/** The rows of a condition as typed, or `null` when it needs text. */
export function readConditionClauses(source: string | null | undefined): ConditionClause[] | null {
  const parsed = parseCondition(source);
  return parsed.ok ? clausesOf(parsed.value) : null;
}

function writeClause({ name, op, value }: ConditionClause): string {
  if (typeof value === 'boolean' && (op === '==' || op === '!=')) {
    return value === (op === '==') ? name : `not ${name}`;
  }
  return `${name} ${op} ${formatValue(value)}`;
}

export function writeConditionClauses(clauses: readonly ConditionClause[]): string {
  return clauses.map(writeClause).join(' and ');
}

/** The rows of state changes as typed, or `null` when they need text. */
export function readEffectClauses(source: string | null | undefined): EffectClause[] | null {
  const parsed = parseEffects(source);
  if (!parsed.ok) return null;
  const rows: EffectClause[] = [];
  for (const effect of parsed.value) {
    const value = literal(effect.value);
    if (value === null) return null;
    rows.push({ name: effect.name, op: effect.op, value });
  }
  return rows;
}

export function writeEffectClauses(clauses: readonly EffectClause[]): string {
  return clauses.map(({ name, op, value }) => `${name} ${op} ${formatValue(value)}`).join('; ');
}
