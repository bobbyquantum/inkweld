import { type ElementTypeSchema, type FieldSchema } from '@models/schema-types';

import { type ElementType } from '../../api-client';

/**
 * Helper to check if an element type is a worldbuilding type.
 * Returns true if the type is ElementType.Worldbuilding (or the string 'WORLDBUILDING').
 */
export function isWorldbuildingType(type: ElementType | string): boolean {
  // Convert to string for comparison to handle both enum and string inputs
  const typeStr = String(type);
  return typeStr === 'WORLDBUILDING';
}

/** What an entry's record holds besides the fields of its template. */
const OWN_KEYS = new Set([
  'id',
  'schemaId',
  'name',
  'createdDate',
  'lastModified',
]);

function isGroup(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Reads a field, which lies in a group when its key has a dot. */
export function readFieldValue(
  data: Record<string, unknown>,
  key: string
): unknown {
  let value: unknown = data;
  for (const part of key.split('.')) {
    if (!isGroup(value)) return undefined;
    value = value[part];
  }
  return value;
}

/** A name for a field without a label: "eyeColor" becomes "Eye Color". */
export function humanizeKey(key: string): string {
  return key
    .replaceAll(/[._]/g, ' ')
    .replaceAll(/([a-z])([A-Z])/g, '$1 $2')
    .replaceAll(/\b\w/g, c => c.toUpperCase());
}

/** The fields that a template asks for, or those that the record has. */
function fieldsOf(
  data: Record<string, unknown>,
  schema: Pick<ElementTypeSchema, 'tabs'> | null
): Pick<FieldSchema, 'key' | 'label'>[] {
  if (schema) return (schema.tabs ?? []).flatMap(tab => tab.fields ?? []);
  return Object.entries(data)
    .filter(([key]) => !OWN_KEYS.has(key) && !key.startsWith('_'))
    .flatMap(([key, value]) =>
      isGroup(value) ? Object.keys(value).map(name => `${key}.${name}`) : [key]
    )
    .map(key => ({ key, label: humanizeKey(key.split('.').at(-1)!) }));
}

/** What a field holds, '' when it is empty or a box that isn't ticked. */
function filledValue(value: unknown): string | true {
  if (value === true) return value;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value.trim();
  if (!Array.isArray(value)) return '';
  return value
    .map(item => filledValue(item))
    .filter(text => text !== '' && text !== true)
    .join(', ');
}

/**
 * What somebody has filled in about an entry, by the labels that its form
 * shows and in that order. A ticked box is `true`. The app's own values, such
 * as ids and dates, are left out.
 */
export function filledFields(
  data: Record<string, unknown>,
  schema: Pick<ElementTypeSchema, 'tabs'> | null
): Record<string, string | true> {
  const filled = new Map<string, string | true>();
  for (const { key, label } of fieldsOf(data, schema)) {
    const value = filledValue(readFieldValue(data, key));
    if (!value) continue;
    // Two tabs can have a field "Notes"
    const former = filled.get(label);
    const areTexts = typeof former === 'string' && typeof value === 'string';
    filled.set(label, areTexts ? `${former}; ${value}` : value);
  }
  return Object.fromEntries(filled);
}
