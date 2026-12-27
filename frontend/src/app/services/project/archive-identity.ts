import {
  type ArchiveIdentity,
  type ArchiveWorldbuildingData,
} from '@models/project-archive';
import { type ElementTypeSchema } from '@models/schema-types';

import { type WorldbuildingIdentity } from '../worldbuilding/worldbuilding.service';

/*
 * The Identity page of an entry keeps its description and picture apart from
 * the template's fields, which can have the same names. Archives had both in
 * `data` before they had `identity`, and versions of Inkweld from then still
 * look there. So `data` holds copies of the two wherever no field has the name.
 */

const IDENTITY_KEYS = ['description', 'image'] as const;

type Template = ElementTypeSchema | undefined;

/**
 * An entry's data and identity as they go into an archive. Copies that an
 * earlier import left among the entry's own values are replaced: nothing kept
 * them up to date. `template` is undefined when its fields aren't known.
 */
export function packIdentity(
  data: Record<string, unknown>,
  { appearance, ...identity }: WorldbuildingIdentity,
  template: Template
): Pick<ArchiveWorldbuildingData, 'data' | 'identity' | 'appearance'> {
  const packed = { ...data };
  for (const key of IDENTITY_KEYS) {
    const present = packed[key];
    if (isGroup(present)) {
      if (!identity[key]) continue;
      // There is room for both when the group's fields are written one by one.
      for (const [field, value] of Object.entries(present)) {
        packed[`${key}.${field}`] = value;
      }
    } else if (mayBeEntered(present, template, key)) {
      continue;
    }
    if (identity[key]) packed[key] = identity[key];
    else delete packed[key];
  }
  return { data: packed, identity, ...(appearance ? { appearance } : {}) };
}

/**
 * An archived entry's own values and its identity, which archives without
 * `identity` have the copies of only.
 */
export function unpackIdentity(
  { data, identity }: Pick<ArchiveWorldbuildingData, 'data' | 'identity'>,
  template: Template
): Required<Pick<ArchiveWorldbuildingData, 'data' | 'identity'>> {
  const own = { ...data };
  const read: ArchiveIdentity = {};
  for (const key of IDENTITY_KEYS) {
    const value = identity ? identity[key] : data[key];
    // In older archives a group of fields can be in the place of the text.
    if (value && typeof value === 'string') read[key] = value;
    if (!isGroup(own[key]) && !mayBeEntered(own[key], template, key)) {
      delete own[key];
    }
  }
  return { data: own, identity: read };
}

function isGroup(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a value can have been entered in a field of the template. */
function mayBeEntered(value: unknown, template: Template, key: string) {
  return template
    ? template.tabs.some(tab => tab.fields?.some(field => field.key === key))
    : !!value;
}
