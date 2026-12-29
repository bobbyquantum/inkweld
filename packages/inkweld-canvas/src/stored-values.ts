/**
 * Reads what is stored of a canvas: its layers, objects and frames.
 *
 * Anyone who can edit a project can store any value, through the sync
 * connection or with an archive, whatever the model says. Numbers go into
 * calculations and into an exported SVG as they are, where text in place of one
 * could be a script. So a field that is a number in the model is one here too,
 * and so are the words that are measured and drawn.
 */

import { isRecord } from './agent-fields';
import type {
  CanvasFrame,
  CanvasLayer,
  CanvasObject,
  CanvasShadow,
} from './model';

type StoredEntry = CanvasLayer | CanvasObject | CanvasFrame;

/** The names of the fields that hold a `Value`, of every member of a union. */
type FieldsOf<T, Value> = T extends unknown
  ? { [K in keyof T]-?: NonNullable<T[K]> extends Value ? K : never }[keyof T]
  : never;

/**
 * What stands in for a number that is not one: undefined where the model can do
 * without. The type holds every number there is, so none is forgotten here.
 */
const NUMBERS: Record<
  FieldsOf<StoredEntry | CanvasShadow, number>,
  number | undefined
> = {
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  opacity: 1,
  order: 0,
  fontSize: 0,
  strokeWidth: 0,
  tension: 0,
  blur: 0,
  offsetX: 0,
  offsetY: 0,
  cornerRadius: undefined,
  lineHeight: undefined,
  letterSpacing: undefined,
};

/** The same for lists of numbers. */
const NUMBER_LISTS: Record<
  FieldsOf<StoredEntry, number[]>,
  number[] | undefined
> = {
  points: [],
  pressures: undefined,
  dash: undefined,
};

/** The fields that hold a colour. */
const COLORS: ReadonlySet<string> = new Set<FieldsOf<StoredEntry, string>>([
  'fill',
  'stroke',
  'color',
]);

/** The words that a canvas shows. An archive can hold a pin that has none. */
const WORDS: ReadonlyMap<unknown, FieldsOf<StoredEntry, string>> = new Map([
  ['pin', 'label'],
  ['text', 'text'],
]);

const isNumber = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value);

function readField(key: string, value: unknown): unknown {
  if (key === 'shadow') return isRecord(value) ? readFields(value) : undefined;
  if (Object.hasOwn(NUMBERS, key)) {
    return isNumber(value) ? value : NUMBERS[key as keyof typeof NUMBERS];
  }
  if (Object.hasOwn(NUMBER_LISTS, key)) {
    return Array.isArray(value) && value.every(isNumber)
      ? value
      : NUMBER_LISTS[key as keyof typeof NUMBER_LISTS];
  }
  // No colour in SVG, and black on a canvas. Agents could once write that.
  if (value === 'none' && COLORS.has(key)) return 'transparent';
  // A later version may store more. An edit has to put that back as it was.
  return value;
}

function readFields(stored: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(stored).map(([key, value]) => [key, readField(key, value)]),
  );
}

/** One stored layer, object or frame, or null when it is none. */
export function readStoredEntry<T extends StoredEntry>(
  stored: unknown,
): T | null {
  if (!isRecord(stored)) return null;
  const entry = readFields(stored);
  const words = WORDS.get(entry['type']);
  if (words && typeof entry[words] !== 'string') entry[words] = '';
  return entry as unknown as T;
}

/** A stored list of them, without the entries that are none. */
export function readStoredEntries<T extends StoredEntry>(stored: unknown): T[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((entry) => readStoredEntry<T>(entry) ?? []);
}
