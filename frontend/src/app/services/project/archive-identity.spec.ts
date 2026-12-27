import { type ElementTypeSchema } from '@models/schema-types';
import { describe, expect, it } from 'vitest';

import { packIdentity, unpackIdentity } from './archive-identity';

/** A template with fields of these keys. */
function templateWith(...keys: string[]): ElementTypeSchema {
  return {
    id: 'place-v1',
    name: 'Place',
    icon: 'place',
    description: '',
    version: 1,
    tabs: [
      { key: 'notes', label: 'Notes', type: 'prose', fields: [] },
      {
        key: 'basic',
        label: 'Basic Info',
        fields: keys.map(key => ({ key, label: key, type: 'text' })),
      },
    ],
  };
}

const PLAIN = templateWith('name');
const WITH_FIELD = templateWith('name', 'description');
const WITH_GROUP = templateWith('name', 'description.overview');

describe('identity in an archive', () => {
  it('has copies in the data for versions that look there', () => {
    const identity = { description: 'A mill by the river', image: 'media://a' };

    const packed = packIdentity({ name: 'Mill' }, identity, PLAIN);

    expect(packed).toEqual({ data: { name: 'Mill', ...identity }, identity });
    expect(unpackIdentity(packed, PLAIN)).toEqual({
      data: { name: 'Mill' },
      identity,
    });
  });

  it('replaces the copies of an earlier import', () => {
    const data = { name: 'Mill', description: 'Old text', image: 'media://a' };

    const { data: packed } = packIdentity(
      data,
      { description: 'New text' },
      PLAIN
    );

    expect(packed).toEqual({ name: 'Mill', description: 'New text' });
    expect(packIdentity(data, { description: '' }, PLAIN).data).toEqual({
      name: 'Mill',
    });
    expect(data.description).toBe('Old text');
  });

  it('keeps a field with the same name apart', () => {
    const data = { name: 'Key', description: 'Made of brass' };
    const identity = { description: 'Opens the mill' };

    const packed = packIdentity(data, identity, WITH_FIELD);

    expect(packed).toEqual({ data, identity });
    expect(unpackIdentity(packed, WITH_FIELD)).toEqual({ data, identity });
    // An empty field doesn't get the other text either.
    expect(packIdentity({ name: 'Key' }, identity, WITH_FIELD).data).toEqual({
      name: 'Key',
    });
  });

  it('keeps a group of fields with the same name beside the text', () => {
    const data = {
      name: 'The Vales',
      description: { overview: 'Fertile land', towns: ['Hollow'] },
    };
    const identity = { description: 'Where Ada grew up' };

    const packed = packIdentity(data, identity, WITH_GROUP);

    expect(packed.data).toEqual({
      name: 'The Vales',
      description: 'Where Ada grew up',
      'description.overview': 'Fertile land',
      'description.towns': ['Hollow'],
    });
    expect(unpackIdentity(packed, WITH_GROUP)).toEqual({
      data: {
        name: 'The Vales',
        'description.overview': 'Fertile land',
        'description.towns': ['Hollow'],
      },
      identity,
    });
    expect(packIdentity(data, {}, WITH_GROUP).data).toEqual(data);
  });

  it('leaves a value alone when the template is unknown', () => {
    const data = { name: 'Key', description: 'Made of brass' };
    const identity = { description: 'Opens the mill', image: 'media://a' };

    const packed = packIdentity(data, identity, undefined);

    expect(packed).toEqual({ data: { ...data, image: 'media://a' }, identity });
    expect(unpackIdentity(packed, undefined)).toEqual({
      data: { ...data, image: 'media://a' },
      identity,
    });
  });

  it('is read from the data of an older archive', () => {
    const data = { name: 'Mill', description: 'A mill', image: 'media://a' };
    const identity = { description: 'A mill', image: 'media://a' };

    expect(unpackIdentity({ data }, PLAIN)).toEqual({
      data: { name: 'Mill' },
      identity,
    });
    // It says nothing of which of the two the text is.
    expect(unpackIdentity({ data }, WITH_FIELD)).toEqual({
      data: { name: 'Mill', description: 'A mill' },
      identity,
    });
  });

  it('is never a group of fields', () => {
    const data = { description: { overview: 'Fertile land' } };

    expect(unpackIdentity({ data }, WITH_GROUP)).toEqual({
      data,
      identity: {},
    });
  });

  it('carries the appearance beside the data', () => {
    const appearance = {
      menu: { type: 'color', mode: 'auto', value: '#336699' },
    } as const;

    expect(packIdentity({ name: 'Mill' }, { appearance }, PLAIN)).toEqual({
      data: { name: 'Mill' },
      identity: {},
      appearance,
    });
  });
});
