/**
 * Reads the arguments of a tool call by the tool's own input schema, before
 * the tool runs.
 *
 * Some clients send every value as text, lists and objects included, and an
 * assistant can get a name wrong. `{ folderId, recursive: 'false' }` once
 * sorted a whole project: `Boolean('false')` is true, and nothing said that
 * `sort_elements` has no `folderId`. So text is read as what the schema asks
 * for, and what doesn't fit is refused in words the assistant can act on.
 */
import type { McpTool } from './mcp.types';

/** What an assistant can put right. Its message is the answer to the call. */
export class ToolArgumentError extends Error {}

/** The part of JSON Schema that the tools use for an argument. */
export interface ArgumentSchema {
  type?: string | readonly string[];
  /**
   * `null` means something else than leaving the argument out. A keyword of its
   * own, because some clients can't read a list of types.
   */
  nullable?: boolean;
  enum?: readonly string[];
  items?: ArgumentSchema;
}

interface ArgumentType {
  /** What a message calls it. */
  name: string;
  isMet: (value: unknown) => boolean;
  /** The value that text stands for; `isMet` decides whether it is one. */
  fromText: (text: string) => unknown;
}

const NUMBER = /^-?\d+(\.\d+)?$/;
const numberFrom = (text: string) => (NUMBER.test(text) ? Number(text) : text);

const BOOLEANS = new Map([
  ['true', true],
  ['false', false],
]);

function jsonFrom(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const TYPES: Record<string, ArgumentType> = {
  string: {
    name: 'a string',
    isMet: (value) => typeof value === 'string',
    fromText: (text) => text,
  },
  number: {
    name: 'a number',
    isMet: (value) => Number.isFinite(value),
    fromText: numberFrom,
  },
  integer: {
    name: 'a whole number',
    isMet: (value) => Number.isInteger(value),
    fromText: numberFrom,
  },
  boolean: {
    name: 'true or false',
    isMet: (value) => typeof value === 'boolean',
    fromText: (text) => BOOLEANS.get(text.toLowerCase()) ?? text,
  },
  array: {
    name: 'an array',
    isMet: (value) => Array.isArray(value),
    fromText: jsonFrom,
  },
  object: {
    name: 'an object',
    isMet: (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
    fromText: jsonFrom,
  },
  null: {
    name: 'null',
    isMet: (value) => value === null,
    fromText: (text) => text,
  },
};

/** The types an argument can have; none when its schema leaves that open. */
function typesOf(schema: ArgumentSchema): string[] {
  const types = schema.type === undefined ? [] : [schema.type].flat();
  return schema.nullable ? [...types, 'null'] : types;
}

/** Whether `value` stands for an argument that was left out. */
function isLeftOut(value: unknown, schema: ArgumentSchema): boolean {
  if (value === undefined) return true;
  const types = typesOf(schema);
  if (types.length === 0) return false;
  if (value === null) return !types.includes('null');
  // Clients with a form for each argument send '' for those not filled in
  const isAnyText = types.includes('string') && !schema.enum;
  return typeof value === 'string' && !value.trim() && !isAnyText;
}

/** `value` as one of the argument's types, or undefined when it is none of them. */
function asType(value: unknown, schema: ArgumentSchema): unknown {
  const types = typesOf(schema);
  if (types.length === 0 || types.some((type) => TYPES[type].isMet(value))) return value;
  if (typeof value === 'number' && types.includes('string')) return String(value);
  if (typeof value !== 'string') return undefined;

  const text = value.trim();
  for (const type of types) {
    const read = TYPES[type].fromText(text);
    if (TYPES[type].isMet(read)) return read;
  }
  // A single id where a list of them belongs
  const isList =
    types.includes('array') && schema.items && typesOf(schema.items).includes('string');
  return isList ? [value] : undefined;
}

/**
 * The option of `options` that `text` names: that very one, or else the only
 * one that differs from it in case.
 */
function readOption(
  name: string,
  text: string,
  options: readonly string[],
  problems: string[]
): string | undefined {
  if (options.includes(text)) return text;
  const wanted = text.trim().toLowerCase();
  const [option, ...others] = options.filter((candidate) => candidate.toLowerCase() === wanted);
  if (option === undefined || others.length > 0) {
    const list = options.map((candidate) => JSON.stringify(candidate)).join(', ');
    problems.push(`${name} must be one of ${list} (got ${JSON.stringify(text)}).`);
    return undefined;
  }
  return option;
}

/** Read one value. What is wrong with it goes into `problems`, under `name`. */
export function readValue(
  name: string,
  value: unknown,
  schema: ArgumentSchema,
  problems: string[]
): unknown {
  const read = asType(value, schema);
  if (read === undefined) {
    const expected = typesOf(schema).map((type) => TYPES[type].name);
    problems.push(`${name} must be ${expected.join(' or ')}.`);
    return undefined;
  }
  const { items } = schema;
  if (Array.isArray(read) && items) {
    return read.map((item, i) => readValue(`${name}[${i}]`, item, items, problems));
  }
  if (typeof read === 'string' && schema.enum) {
    return readOption(name, read, schema.enum, problems);
  }
  return read;
}

/**
 * The arguments of a call as the tool's schema describes them, without those
 * that were left out. Throws a `ToolArgumentError` that names everything that
 * is wrong with them.
 */
export function readToolArguments(tool: McpTool, given: unknown): Record<string, unknown> {
  const properties = (tool.inputSchema.properties ?? {}) as Record<string, ArgumentSchema>;
  const names = Object.keys(properties);
  // Some clients send a made-up argument to a tool that takes none
  if (names.length === 0) return {};
  if (!TYPES.object.isMet(given ?? {})) {
    throw new ToolArgumentError('The arguments must be an object.');
  }

  const sent = new Map(Object.entries((given ?? {}) as Record<string, unknown>));
  const problems: string[] = [];
  const args: Record<string, unknown> = {};
  for (const name of names) {
    const value = sent.get(name);
    if (!isLeftOut(value, properties[name])) {
      args[name] = readValue(name, value, properties[name], problems);
    }
  }

  const missing = (tool.inputSchema.required ?? []).filter((name) => !(name in args));
  if (missing.length > 0) problems.push(`Missing: ${missing.join(', ')}.`);
  const unknown = [...sent.keys()].filter(
    (name) => !names.includes(name) && sent.get(name) !== undefined
  );
  if (unknown.length > 0) {
    problems.push(
      `${tool.name} doesn't know ${unknown.join(', ')}. Its arguments are ${names.join(', ')}.`
    );
  }
  if (problems.length > 0) throw new ToolArgumentError(problems.join(' '));
  return args;
}
