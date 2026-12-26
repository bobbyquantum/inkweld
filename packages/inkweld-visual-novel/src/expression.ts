/**
 * The small language writers use for conditions and state changes:
 *
 *   charm >= 3 and not met_juno
 *   trust += 1; nickname = "Deathjack"
 *
 * It is parsed here and walked by {@link evaluate}; story text never reaches
 * `eval`, so an exported novel can only read and change its own state.
 */

export type StoryValue = number | boolean | string;

export type BinaryOperator =
  'and' | 'or' | '==' | '!=' | '>=' | '<=' | '>' | '<' | '+' | '-' | '*' | '/';

export type Expression =
  | { type: 'value'; value: StoryValue }
  | { type: 'variable'; name: string }
  | { type: 'call'; name: StoryFunction; args: Expression[] }
  | { type: 'unary'; op: 'not' | '-'; arg: Expression }
  | { type: 'binary'; op: BinaryOperator; left: Expression; right: Expression };

export type AssignOperator = '=' | '+=' | '-=';

export interface Effect {
  name: string;
  op: AssignOperator;
  value: Expression;
}

/** Functions a condition can call, and how many arguments each takes. */
export const STORY_FUNCTIONS = { seen: 1, random: 2 } as const;
export type StoryFunction = keyof typeof STORY_FUNCTIONS;

export type ExpressionErrorCode =
  | 'unexpected'
  | 'unfinished'
  | 'unclosedText'
  | 'unknownFunction'
  | 'wrongArguments'
  | 'expectedVariable'
  | 'expectedAssignment';

/** A problem in what the writer typed. `token` is the piece at fault. */
export class ExpressionError extends Error {
  constructor(
    readonly code: ExpressionErrorCode,
    readonly position: number,
    readonly token = '',
  ) {
    super(token ? `${code}: ${token}` : code);
    this.name = 'ExpressionError';
  }
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: ExpressionError };

interface Token {
  kind: 'number' | 'text' | 'name' | 'symbol' | 'end';
  text: string;
  at: number;
}

const NAME_START = /[\p{L}_]/u;
const NAME_PART = /[\p{L}\p{M}\p{N}_]/u;
const DIGIT = /\d/;
const SYMBOLS = ['&&', '||', '==', '!=', '>=', '<=', '+=', '-='] as const;
const SINGLE_SYMBOLS = new Set('><+-*/=!(),;');

/** Words with a meaning of their own; none can be a variable's name. */
const KEYWORDS = new Set(['and', 'or', 'not', 'true', 'false']);

/** Whether `name` can be used for a variable. */
export function isVariableName(name: string): boolean {
  const chars = Array.from(name);
  return (
    chars.length > 0 &&
    NAME_START.test(chars[0]) &&
    chars.every((c) => NAME_PART.test(c)) &&
    !KEYWORDS.has(name) &&
    !(name in STORY_FUNCTIONS)
  );
}

/** Turn a label such as "Trust in Juno" into a usable variable name. */
export function toVariableName(label: string): string {
  const words = label
    .normalize('NFC')
    .trim()
    .toLocaleLowerCase('en')
    .replaceAll(/['’]/g, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
    .join('_');
  const name = words && !NAME_START.test(Array.from(words)[0]) ? `v_${words}` : words;
  return isVariableName(name) || !name ? name : `${name}_`;
}

function readWhile(source: string, from: number, test: RegExp): number {
  let at = from;
  while (at < source.length) {
    const char = String.fromCodePoint(source.codePointAt(at)!);
    if (!test.test(char)) break;
    at += char.length;
  }
  return at;
}

/** Word processors and phones turn quotes curly. What may close each: */
const CURLY_QUOTES: Record<string, { curly: RegExp; straight: string }> = {
  '“': { curly: /[“”]/, straight: '"' },
  '”': { curly: /[“”]/, straight: '"' },
  '‘': { curly: /[‘’]/, straight: "'" },
  '’': { curly: /[‘’]/, straight: "'" },
};

/** Whether a character ends the text that starts at `from`. */
function closingQuote(source: string, from: number): (char: string) => boolean {
  const quotes = CURLY_QUOTES[source[from]];
  if (quotes?.curly.test(source.slice(from + 1))) return (char) => quotes.curly.test(char);
  return (char) => char === (quotes?.straight ?? source[from]);
}

function readText(source: string, from: number): { text: string; end: number } {
  const closes = closingQuote(source, from);
  let text = '';
  let at = from + 1;
  while (at < source.length && !closes(source[at])) {
    if (source[at] === '\\' && at + 1 < source.length) at++;
    text += source[at];
    at++;
  }
  if (at >= source.length) throw new ExpressionError('unclosedText', from, source.slice(from));
  return { text, end: at + 1 };
}

/** Where the number at `from` ends, with its decimals if it has any. */
function endOfNumber(source: string, from: number): number {
  const end = readWhile(source, from, DIGIT);
  const hasDecimals = source[end] === '.' && DIGIT.test(source[end + 1] ?? '');
  return hasDecimals ? readWhile(source, end + 1, DIGIT) : end;
}

function readSymbol(source: string, at: number, char: string): string {
  const pair = SYMBOLS.find((s) => source.startsWith(s, at));
  if (pair) return pair;
  if (SINGLE_SYMBOLS.has(char)) return char;
  throw new ExpressionError('unexpected', at, char);
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < source.length) {
    const char = String.fromCodePoint(source.codePointAt(at)!);
    if (char === '\n') {
      tokens.push({ kind: 'symbol', text: ';', at });
      at++;
    } else if (/\s/.test(char)) {
      at++;
    } else if (DIGIT.test(char)) {
      const end = endOfNumber(source, at);
      tokens.push({ kind: 'number', text: source.slice(at, end), at });
      at = end;
    } else if (char === '"' || char === "'" || char in CURLY_QUOTES) {
      const { text, end } = readText(source, at);
      tokens.push({ kind: 'text', text, at });
      at = end;
    } else if (NAME_START.test(char)) {
      const end = readWhile(source, at, NAME_PART);
      tokens.push({ kind: 'name', text: source.slice(at, end), at });
      at = end;
    } else {
      const symbol = readSymbol(source, at, char);
      tokens.push({ kind: 'symbol', text: symbol, at });
      at += symbol.length;
    }
  }
  tokens.push({ kind: 'end', text: '', at: source.length });
  return tokens;
}

/** Symbols that mean the same as a word or another symbol. */
const OPERATOR_ALIASES: Record<string, BinaryOperator> = {
  '&&': 'and',
  '||': 'or',
  '=': '==',
};

/** Binary operators from loosest to tightest. */
const PRECEDENCE: readonly (readonly BinaryOperator[])[] = [
  ['or'],
  ['and'],
  ['==', '!=', '>=', '<=', '>', '<'],
  ['+', '-'],
  ['*', '/'],
];
const COMPARISON_LEVEL = 2;

class Parser {
  private index = 0;

  constructor(private readonly tokens: Token[]) {}

  get next(): Token {
    return this.tokens[this.index];
  }

  atEnd(): boolean {
    return this.next.kind === 'end';
  }

  is(...texts: string[]): boolean {
    const { kind, text } = this.next;
    return (kind === 'symbol' || kind === 'name') && texts.includes(text);
  }

  accept(...texts: string[]): boolean {
    if (!this.is(...texts)) return false;
    this.index++;
    return true;
  }

  take(): Token {
    return this.tokens[this.index++];
  }

  fail(): never {
    const { kind, at, text } = this.next;
    throw new ExpressionError(kind === 'end' ? 'unfinished' : 'unexpected', at, text);
  }

  expression(level = 0): Expression {
    if (level === COMPARISON_LEVEL && this.accept('not', '!')) {
      return { type: 'unary', op: 'not', arg: this.expression(level) };
    }
    if (level === PRECEDENCE.length) return this.unary();
    let left = this.expression(level + 1);
    for (;;) {
      const op = this.operator(level);
      if (!op) return left;
      this.index++;
      left = { type: 'binary', op, left, right: this.expression(level + 1) };
    }
  }

  private operator(level: number): BinaryOperator | null {
    const { kind, text } = this.next;
    if (kind !== 'symbol' && kind !== 'name') return null;
    const op = OPERATOR_ALIASES[text] ?? (text as BinaryOperator);
    return PRECEDENCE[level].includes(op) ? op : null;
  }

  private unary(): Expression {
    if (this.accept('-')) return { type: 'unary', op: '-', arg: this.unary() };
    if (this.accept('not', '!')) return { type: 'unary', op: 'not', arg: this.unary() };
    return this.primary();
  }

  private primary(): Expression {
    if (this.accept('(')) {
      const inner = this.expression();
      if (!this.accept(')')) this.fail();
      return inner;
    }
    const { kind, text } = this.next;
    if (kind === 'number') {
      this.index++;
      return { type: 'value', value: Number(text) };
    }
    if (kind === 'text') {
      this.index++;
      return { type: 'value', value: text };
    }
    if (kind !== 'name' || text === 'and' || text === 'or') this.fail();
    const name = this.take();
    if (text === 'true' || text === 'false') return { type: 'value', value: text === 'true' };
    if (this.is('(')) return this.call(name);
    return { type: 'variable', name: text };
  }

  private call({ text, at }: Token): Expression {
    if (!Object.hasOwn(STORY_FUNCTIONS, text)) {
      throw new ExpressionError('unknownFunction', at, text);
    }
    const name = text as StoryFunction;
    this.index++;
    const args: Expression[] = [];
    while (!this.is(')')) {
      args.push(this.expression());
      if (!this.accept(',')) break;
    }
    if (!this.accept(')')) this.fail();
    if (args.length !== STORY_FUNCTIONS[name]) {
      throw new ExpressionError('wrongArguments', at, name);
    }
    return { type: 'call', name, args };
  }

  /** `x = 1`, `x += 1`, `x` (make it true) or `not x` (make it false). */
  effect(): Effect {
    const negated = this.accept('not', '!');
    const { kind, text, at } = this.next;
    if (kind !== 'name' || !isVariableName(text)) {
      throw new ExpressionError('expectedVariable', at, text);
    }
    this.index++;
    const isWhole = this.atEnd() || this.is(';', ',');
    if (negated || isWhole) {
      if (!isWhole) this.fail();
      return { name: text, op: '=', value: { type: 'value', value: !negated } };
    }
    if (!this.is('=', '+=', '-=')) {
      throw new ExpressionError('expectedAssignment', this.next.at, this.next.text);
    }
    const op = this.take().text as AssignOperator;
    return { name: text, op, value: this.expression() };
  }
}

function attempt<T>(parse: () => T): Parsed<T> {
  try {
    return { ok: true, value: parse() };
  } catch (error) {
    if (error instanceof ExpressionError) return { ok: false, error };
    throw error;
  }
}

/** Parse a condition. Blank input is `null`: no condition. */
export function parseCondition(source: string | null | undefined): Parsed<Expression | null> {
  if (!source?.trim()) return { ok: true, value: null };
  return attempt(() => {
    const parser = new Parser(tokenize(source.trim()));
    const expression = parser.expression();
    if (!parser.atEnd()) parser.fail();
    return expression;
  });
}

/** Parse state changes separated by `;`, `,` or new lines. */
export function parseEffects(source: string | null | undefined): Parsed<Effect[]> {
  if (!source?.trim()) return { ok: true, value: [] };
  return attempt(() => {
    const parser = new Parser(tokenize(source));
    const effects: Effect[] = [];
    while (!parser.atEnd()) {
      if (parser.accept(';', ',')) continue;
      effects.push(parser.effect());
      if (!parser.atEnd() && !parser.is(';', ',')) parser.fail();
    }
    return effects;
  });
}

/** What an expression can read while a story plays. */
export interface StoryScope {
  get(name: string): StoryValue | undefined;
  /** How often a passage or chapter has been entered. */
  seen(id: string): number;
  /** A number from 0 up to (not including) 1. */
  random(): number;
}

function toNumber(value: StoryValue): number {
  const number = Number(value);
  return Number.isNaN(number) ? 0 : number;
}

function sameValue(a: StoryValue, b: StoryValue): boolean {
  if (typeof a === typeof b) return a === b;
  if (typeof a === 'string' || typeof b === 'string') return String(a) === String(b);
  return Number(a) === Number(b);
}

function add(left: StoryValue, right: StoryValue): StoryValue {
  return typeof left === 'string' || typeof right === 'string'
    ? `${left}${right}`
    : toNumber(left) + toNumber(right);
}

function divide(left: StoryValue, right: StoryValue): number {
  const by = toNumber(right);
  return by === 0 ? 0 : toNumber(left) / by;
}

function binary(op: BinaryOperator, left: StoryValue, right: StoryValue): StoryValue {
  switch (op) {
    case '==':
      return sameValue(left, right);
    case '!=':
      return !sameValue(left, right);
    case '>=':
      return toNumber(left) >= toNumber(right);
    case '<=':
      return toNumber(left) <= toNumber(right);
    case '>':
      return toNumber(left) > toNumber(right);
    case '<':
      return toNumber(left) < toNumber(right);
    case '+':
      return add(left, right);
    case '-':
      return toNumber(left) - toNumber(right);
    case '*':
      return toNumber(left) * toNumber(right);
    case '/':
      return divide(left, right);
    case 'and':
      return Boolean(left) && Boolean(right);
    case 'or':
      return Boolean(left) || Boolean(right);
  }
}

function call(name: StoryFunction, args: StoryValue[], scope: StoryScope): StoryValue {
  if (name === 'seen') return scope.seen(String(args[0]));
  const from = Math.ceil(Math.min(toNumber(args[0]), toNumber(args[1])));
  const to = Math.floor(Math.max(toNumber(args[0]), toNumber(args[1])));
  return from + Math.floor(scope.random() * (to - from + 1));
}

/** Work out an expression. A variable nobody declared counts as `false`. */
export function evaluate(expression: Expression, scope: StoryScope): StoryValue {
  switch (expression.type) {
    case 'value':
      return expression.value;
    case 'variable':
      return scope.get(expression.name) ?? false;
    case 'call':
      return call(
        expression.name,
        expression.args.map((arg) => evaluate(arg, scope)),
        scope,
      );
    case 'unary': {
      const value = evaluate(expression.arg, scope);
      return expression.op === 'not' ? !value : -toNumber(value);
    }
    case 'binary':
      return binary(
        expression.op,
        evaluate(expression.left, scope),
        evaluate(expression.right, scope),
      );
  }
}

/** The value a variable has after `effect`. */
export function applyEffect(effect: Effect, scope: StoryScope): StoryValue {
  const value = evaluate(effect.value, scope);
  if (effect.op === '=') return value;
  const current = scope.get(effect.name) ?? 0;
  return effect.op === '+=' ? add(current, value) : toNumber(current) - toNumber(value);
}

/** Visit an expression and everything inside it. */
export function walkExpression(expression: Expression, visit: (e: Expression) => void): void {
  visit(expression);
  if (expression.type === 'call') {
    for (const arg of expression.args) walkExpression(arg, visit);
  } else if (expression.type === 'unary') {
    walkExpression(expression.arg, visit);
  } else if (expression.type === 'binary') {
    walkExpression(expression.left, visit);
    walkExpression(expression.right, visit);
  }
}

/** Variables an expression reads. */
export function variablesIn(expression: Expression | null): string[] {
  const names = new Set<string>();
  if (expression) {
    walkExpression(expression, (e) => {
      if (e.type === 'variable') names.add(e.name);
    });
  }
  return [...names];
}

/** `value` as it is written in the language. */
export function formatValue(value: StoryValue): string {
  if (typeof value !== 'string') return String(value);
  const escaped = value.replaceAll('\\', String.raw`\\`).replaceAll('"', String.raw`\"`);
  return `"${escaped}"`;
}
