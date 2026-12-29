import { describe, expect, it } from 'vitest';

import { ElementType } from '../../api-client';
import { filledFields, isWorldbuildingType } from './worldbuilding.utils';

describe('worldbuilding.utils', () => {
  describe('isWorldbuildingType', () => {
    it('should return true for WORLDBUILDING string', () => {
      expect(isWorldbuildingType('WORLDBUILDING')).toBe(true);
    });

    it('should return false for non-worldbuilding types', () => {
      expect(isWorldbuildingType(ElementType.Item)).toBe(false);
      expect(isWorldbuildingType(ElementType.Folder)).toBe(false);
      expect(isWorldbuildingType(ElementType.VisualNovel)).toBe(false);
    });

    it('should return false for other strings', () => {
      expect(isWorldbuildingType('SOME_OTHER_TYPE')).toBe(false);
      expect(isWorldbuildingType('CHARACTER')).toBe(false);
      expect(isWorldbuildingType('LOCATION')).toBe(false);
    });

    it('should handle edge cases', () => {
      expect(isWorldbuildingType('')).toBe(false);
      expect(isWorldbuildingType('worldbuilding')).toBe(false); // lowercase
    });
  });

  describe('filledFields', () => {
    const template = {
      tabs: [
        {
          key: 'basic',
          label: 'Basic',
          fields: [
            { key: 'fullName', label: 'Full Name', type: 'text' },
            { key: 'age', label: 'Age', type: 'number' },
            { key: 'isRetired', label: 'Retired', type: 'checkbox' },
            { key: 'notes', label: 'Notes', type: 'textarea' },
          ],
        },
        {
          key: 'appearance',
          label: 'Appearance',
          fields: [
            { key: 'appearance.eyeColor', label: 'Eyes', type: 'text' },
            { key: 'appearance.clothes', label: 'Clothes', type: 'array' },
            { key: 'appearance.notes', label: 'Notes', type: 'textarea' },
          ],
        },
        { key: 'story', label: 'Story', type: 'prose' as const, fields: [] },
      ],
    };

    /** What the app keeps in the record of an entry for itself. */
    const own = {
      id: 'g_TdXXeS70VTtvwX1uAh',
      schemaId: 'character-v1',
      name: 'Ada',
      createdDate: '2026-12-24T23:42:11.005Z',
      lastModified: '2026-12-25T10:00:00.000Z',
    };

    it('should name the fields as the form does, in its order, with those of a group', () => {
      const data = {
        ...own,
        appearance: { clothes: ['Cloak', 'Boots'], eyeColor: 'Violet' },
        isRetired: true,
        age: 34,
        fullName: 'Ada Vane',
      };

      expect(Object.entries(filledFields(data, template))).toEqual([
        ['Full Name', 'Ada Vane'],
        ['Age', '34'],
        ['Retired', true],
        ['Eyes', 'Violet'],
        ['Clothes', 'Cloak, Boots'],
      ]);
    });

    it('should leave out what is empty', () => {
      const data = {
        fullName: ' ',
        age: null,
        isRetired: false,
        notes: undefined,
        appearance: { clothes: ['', null], eyeColor: '' },
      };

      expect(filledFields(data, template)).toEqual({});
    });

    it('should keep the texts of fields that have the same name', () => {
      const data = { notes: 'Limps', appearance: { notes: 'Often muddy' } };

      expect(filledFields(data, template)).toEqual({
        Notes: 'Limps; Often muddy',
      });
    });

    it('should leave out a group that a field has taken the place of', () => {
      expect(filledFields({ appearance: 'Tall' }, template)).toEqual({});
    });

    it('should name the fields after their keys without a template', () => {
      const data = {
        ...own,
        _draft: 'x',
        homeTown: 'Port Vane',
        appearance: { eyeColor: 'Violet', hair: '' },
      };

      expect(filledFields(data, null)).toEqual({
        'Home Town': 'Port Vane',
        'Eye Color': 'Violet',
      });
    });
  });
});
