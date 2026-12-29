/**
 * Field routing for the `update_worldbuilding` MCP tool.
 *
 * A worldbuilding element doc keeps two maps of user data: `identity` (the
 * Identity panel every element has — description and image) and
 * `worldbuilding` (the fields its template defines). A template may define a
 * field whose key is also an identity key (`description` in older templates),
 * so a bare key is resolved against the element's schema first.
 */
import {
  type FieldRelationshipRecord,
  linkedTargetIds,
  type RelationshipFieldDefinition,
  relationshipFieldsOfSchema,
} from '@inkweld/project-library';
import { expandWorldbuildingPaths, flattenToPaths } from '../../utils/yjs-map-path';
import { type ArgumentSchema, readValue } from '../tool-arguments';

/** Identity keys a bare field name can address when the schema doesn't claim it. */
export const IDENTITY_FIELD_KEYS: ReadonlySet<string> = new Set(['description', 'image']);

const IDENTITY_PREFIX = 'identity.';
const WORLDBUILDING_PREFIX = 'worldbuilding.';

export interface RoutedWorldbuildingFields {
  identity: Record<string, unknown>;
  worldbuilding: Record<string, unknown>;
}

/** Collect every field key defined in a schema's tabs. */
export function schemaFieldKeys(schema: unknown): Set<string> {
  const keys = new Set<string>();
  const tabs = (schema as { tabs?: unknown } | null)?.tabs;
  if (!Array.isArray(tabs)) return keys;
  for (const tab of tabs) {
    const fields = (tab as { fields?: unknown } | null)?.fields;
    if (!Array.isArray(fields)) continue;
    for (const field of fields) {
      const key = (field as { key?: unknown } | null)?.key;
      if (typeof key === 'string') keys.add(key);
    }
  }
  return keys;
}

/**
 * Split `update_worldbuilding` input between the identity and worldbuilding maps.
 *
 * - `identity.<key>` always writes the identity map.
 * - `worldbuilding.<key>` always writes the template field.
 * - A bare key writes the template field when the element's schema defines
 *   it, otherwise the identity map for `description`/`image`, otherwise the
 *   worldbuilding map.
 */
export function routeWorldbuildingFields(
  fields: Record<string, unknown>,
  schemaKeys: ReadonlySet<string>
): RoutedWorldbuildingFields {
  const routed: RoutedWorldbuildingFields = { identity: {}, worldbuilding: {} };
  for (const [key, value] of Object.entries(fields)) {
    if (key.startsWith(IDENTITY_PREFIX)) {
      routed.identity[key.slice(IDENTITY_PREFIX.length)] = value;
    } else if (key.startsWith(WORLDBUILDING_PREFIX)) {
      routed.worldbuilding[key.slice(WORLDBUILDING_PREFIX.length)] = value;
    } else if (!schemaKeys.has(key) && IDENTITY_FIELD_KEYS.has(key)) {
      routed.identity[key] = value;
    } else {
      routed.worldbuilding[key] = value;
    }
  }
  return routed;
}

/**
 * The choices of a select field: what it stores, and that by the label people
 * see. A label that several options have stands for none of them.
 */
function fieldOptions(options: unknown): { values: string[]; byLabel: Map<string, string | null> } {
  const values: string[] = [];
  const byLabel = new Map<string, string | null>();
  for (const option of Array.isArray(options) ? options : []) {
    const { value, label } = isRecord(option) ? option : { value: option, label: null };
    if (typeof value !== 'string') continue;
    values.push(value);
    if (typeof label !== 'string') continue;
    const wanted = label.trim().toLowerCase();
    byLabel.set(wanted, byLabel.has(wanted) ? null : value);
  }
  return { values, byLabel };
}

/** What a field of the template holds, as an argument; null for a type that isn't known here. */
function fieldArgument({ type, options }: TemplateField): ArgumentSchema | null {
  const text = { type: 'string' };
  const { values } = fieldOptions(options);
  const choice = values.length > 0 ? { ...text, enum: values } : text;
  switch (type) {
    case 'text':
    case 'textarea':
    case 'date':
      return text;
    case 'number':
      return { type: 'number' };
    case 'checkbox':
      return { type: 'boolean' };
    case 'select':
      return choice;
    case 'multiselect':
      return { type: 'array', items: choice };
    case 'array':
      return { type: 'array', items: text };
    default:
      return null;
  }
}

/** Read the `value` given for `field`. What is wrong with it goes into `problems`. */
function readFieldValue(field: TemplateField, value: unknown, problems: string[]): unknown {
  const argument = fieldArgument(field);
  // Null and '' clear a field
  if (!argument || value === null || (value === '' && argument.type !== 'array')) return value;
  if (argument.type === 'array' && typeof value === 'string' && !value.trim().startsWith('[')) {
    problems.push(`"${field.key}" is a list: send all of its entries, in an array.`);
    return undefined;
  }
  const { values, byLabel } = fieldOptions(field.options);
  const byValue = (given: unknown) =>
    typeof given === 'string' && !values.includes(given)
      ? (byLabel.get(given.trim().toLowerCase()) ?? given)
      : given;
  const name = `"${field.key}"`;
  if (argument.type !== 'array') return readValue(name, byValue(value), argument, problems);
  // A list can come as text, and its labels are only there once it is read
  const list = readValue(name, value, { type: 'array' }, problems);
  return Array.isArray(list) ? readValue(name, list.map(byValue), argument, problems) : undefined;
}

/**
 * The `updates` of an entry's worldbuilding map by the fields of its template,
 * and what can't be written. The app shows nothing of a key that the template
 * doesn't have, nor of a value of another kind, and text for a group of fields
 * (`personality` for `personality.traits`) would take the place of all of them.
 * An entry without a template takes any key.
 */
export function readTemplateFields(
  updates: Record<string, unknown>,
  schema: unknown
): { values: Record<string, unknown>; problems: string[] } {
  if (!schema) return { values: updates, problems: [] };
  const fields = new Map(schemaFields(schema).map((field) => [field.key, field]));
  const values: Record<string, unknown> = {};
  const problems: string[] = [];
  const unknown: string[] = [];
  // An empty object has no paths. For a group it changes nothing, else it is a mistake
  const empty = Object.entries(updates).filter(
    ([path, value]) =>
      isRecord(value) &&
      Object.keys(value).length === 0 &&
      ![...fields.keys()].some((key) => key.startsWith(`${path}.`))
  );
  const paths = [
    ...expandWorldbuildingPaths(updates),
    ...empty.map(([path, value]) => ({ path, value })),
  ];
  for (const { path, value } of paths) {
    const field = fields.get(path);
    const group = [...fields.keys()].filter((key) => key.startsWith(`${path}.`));
    if (field) {
      values[path] = readFieldValue(field, value, problems);
    } else if (group.length > 0) {
      problems.push(
        `"${path}" is a group of fields, not a field. Write its fields: ${group.join(', ')}.`
      );
    } else {
      unknown.push(`"${path}"`);
    }
  }
  if (unknown.length > 0) {
    problems.push(
      `The template has no field ${unknown.join(', ')}. Its fields: ${[...fields.keys()].join(', ')}.`
    );
  }
  return { values, problems };
}

/** What the app can show as the picture of an entry; an empty text takes it away. */
const PICTURE_ADDRESS = /^(media:\/\/|https?:\/\/|data:image\/|$)/i;

/** What can't be written to the identity map, whose keys are the same for every entry. */
export function identityProblems(updates: Record<string, unknown>): string[] {
  return Object.entries(updates).flatMap(([key, value]) => {
    if (key === 'appearance' || key.startsWith('appearance.')) return [];
    if (!IDENTITY_FIELD_KEYS.has(key)) {
      return [
        `There is no identity field "${key}", only ${[...IDENTITY_FIELD_KEYS].join(' and ')}.`,
      ];
    }
    if (value === null) return [];
    if (typeof value !== 'string') return [`"${key}" must be a string.`];
    if (key !== 'image' || PICTURE_ADDRESS.test(value)) return [];
    return [
      '"image" must be the address of a picture: a media:// URL from list_project_media, or an https:// one.',
    ];
  });
}

export interface WorldbuildingDefaults {
  /** Template field defaults; dotted keys are nested fields. */
  worldbuilding: Record<string, unknown>;
  /** Identity defaults (`appearance` flattened to dotted keys, `image`). */
  identity: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface TemplateField {
  key: string;
  type: unknown;
  options: unknown;
}

/** Every field in a schema's tabs, skipping malformed entries. */
function schemaFields(schema: unknown): TemplateField[] {
  const tabs = (schema as { tabs?: unknown } | null)?.tabs;
  if (!Array.isArray(tabs)) return [];
  return tabs.flatMap((tab) => {
    const fields = (tab as { fields?: unknown } | null)?.fields;
    if (!Array.isArray(fields)) return [];
    return fields.flatMap((field) => {
      const { key, type, options } = (field ?? {}) as Partial<TemplateField>;
      return typeof key === 'string' && key ? [{ key, type, options }] : [];
    });
  });
}

/**
 * Add one field's empty value to `defaults`. A key can't hold both a value and
 * dotted child fields, so whichever is defined first wins and the skeleton can
 * always be written; `nestedParents` records the keys claimed by dotted fields.
 */
function addFieldDefault(
  defaults: Record<string, unknown>,
  nestedParents: Set<string>,
  key: string,
  type: unknown
): void {
  const empty = type === 'array' ? [] : '';
  const dot = key.indexOf('.');
  if (dot <= 0) {
    if (!nestedParents.has(key) && (defaults[key] ?? null) === null) defaults[key] = empty;
    return;
  }
  const parent = key.slice(0, dot);
  const existing = defaults[parent] ?? null;
  if (existing !== null && !isRecord(existing)) return;
  nestedParents.add(parent);
  if (type === 'array' || !(key in defaults)) defaults[key] = empty;
}

/**
 * The empty field skeleton a new element of this schema starts with: schema
 * default values, an empty value for every template field (a nested map for
 * dotted keys, `[]` for arrays), and the schema's default appearance and
 * image. The frontend's `initializeWorldbuildingElement` stores the same but
 * for the empty values. Relationship fields live in the relationships store
 * and are skipped, a default value for one included.
 */
export function worldbuildingDefaults(schema: unknown): WorldbuildingDefaults {
  const s = (schema ?? {}) as {
    defaultValues?: unknown;
    defaultAppearance?: unknown;
    defaultImage?: unknown;
  };
  const relationshipKeys = new Set(relationshipFieldsOfSchema(schema).map((field) => field.key));
  const worldbuilding: Record<string, unknown> = isRecord(s.defaultValues)
    ? Object.fromEntries(
        Object.entries(s.defaultValues).filter(([key]) => !relationshipKeys.has(key))
      )
    : {};
  const nestedParents = new Set<string>();
  for (const { key, type } of schemaFields(schema)) {
    if (type !== 'relationship') addFieldDefault(worldbuilding, nestedParents, key, type);
  }

  const identity: Record<string, unknown> = {};
  if (isRecord(s.defaultAppearance)) {
    for (const { path, value } of flattenToPaths(s.defaultAppearance, 'appearance')) {
      identity[path] = value;
    }
  }
  if (typeof s.defaultImage === 'string' && s.defaultImage) identity.image = s.defaultImage;

  return { worldbuilding, identity };
}

export interface SplitRelationshipUpdates {
  /** Values given for relationship fields, by field. */
  relationship: Map<RelationshipFieldDefinition, unknown>;
  /** Everything else, for the worldbuilding map. */
  rest: Record<string, unknown>;
}

/**
 * Take the values for relationship fields out of `update_worldbuilding`'s
 * worldbuilding-map updates. A relationship field's value is its
 * relationships, never a key in the map. A field keyed `group.link` is found
 * both as a dotted key and inside an object value for `group`.
 */
export function splitRelationshipUpdates(
  updates: Record<string, unknown>,
  fields: readonly RelationshipFieldDefinition[]
): SplitRelationshipUpdates {
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const relationship = new Map<RelationshipFieldDefinition, unknown>();
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(updates)) {
    const field = byKey.get(key);
    if (field) {
      relationship.set(field, value);
      continue;
    }
    if (!isRecord(value)) {
      rest[key] = value;
      continue;
    }
    const kept: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(value)) {
      const child = byKey.get(`${key}.${childKey}`);
      if (child) relationship.set(child, childValue);
      else kept[childKey] = childValue;
    }
    if (Object.keys(kept).length > 0 || Object.keys(value).length === 0) rest[key] = kept;
  }
  return { relationship, rest };
}

/** Path segments that would reach an object's prototype instead of its own data. */
const UNSAFE_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

/**
 * Set `value` at a dotted `path` of a plain object, unless a parent holds a
 * non-object. Field keys come from project data, so a path through
 * `__proto__` and the like is skipped and only own properties are followed.
 */
function setPlainPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.');
  if (parts.some((part) => UNSAFE_PATH_SEGMENTS.has(part))) return;
  let container = target;
  for (const part of parts.slice(0, -1)) {
    const existing = Object.hasOwn(container, part) ? container[part] : undefined;
    if (existing === undefined || existing === null) {
      const child: Record<string, unknown> = {};
      container[part] = child;
      container = child;
    } else if (isRecord(existing)) {
      container = existing;
    } else {
      return;
    }
  }
  container[parts.at(-1) as string] = value;
}

/**
 * Put the value of each of the schema's relationship fields into `data` (an
 * element's worldbuilding map as plain JSON): the ids of the elements it
 * links, read from the relationships store. Any copy an older MCP write left
 * in the map is replaced, so reads always match the relationships.
 */
export function withRelationshipFieldValues(
  data: Record<string, unknown>,
  schema: unknown,
  sourceElementId: string,
  relationships: readonly FieldRelationshipRecord[],
  elementExists: (id: string) => boolean = () => true
): Record<string, unknown> {
  for (const field of relationshipFieldsOfSchema(schema)) {
    // A field without a relationship type links nothing yet
    const value = field.relationshipTypeId
      ? linkedTargetIds(sourceElementId, field.relationshipTypeId, relationships, elementExists)
      : [];
    setPlainPath(data, field.key, value);
  }
  return data;
}
