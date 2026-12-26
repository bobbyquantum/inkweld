import { describe, expect, it } from 'vitest';

import {
  getCategoryIcon,
  getCategoryLabelKey,
  normalizeRelationshipCategory,
  RelationshipCategory,
  type RelationshipTypeDefinition,
  withNormalizedCategory,
} from './element-ref.model';

describe('RelationshipCategory helpers', () => {
  it('should map every category to a non-empty icon', () => {
    const categories = Object.values(RelationshipCategory);
    expect(categories.length).toBeGreaterThan(8);
    for (const category of categories) {
      expect(getCategoryIcon(category), category).toBeTruthy();
    }
  });

  it('should map every category to its label key', () => {
    const categories = Object.values(RelationshipCategory);
    for (const category of categories) {
      expect(getCategoryLabelKey(category)).toBe(
        `relationships.categories.${category}`
      );
    }
  });

  it('should return the link icon for an unknown category', () => {
    expect(getCategoryIcon('unknown' as RelationshipCategory)).toBe('link');
  });

  it('should return "Other" for an unknown category', () => {
    expect(getCategoryLabelKey('unknown' as RelationshipCategory)).toBe(
      'relationships.categories.custom'
    );
  });
});

describe('normalizeRelationshipCategory', () => {
  it('accepts a known category in any case', () => {
    expect(normalizeRelationshipCategory('familial')).toBe(
      RelationshipCategory.Familial
    );
    expect(normalizeRelationshipCategory('SOCIAL')).toBe(
      RelationshipCategory.Social
    );
  });

  it('reads an unknown or missing category as custom', () => {
    expect(normalizeRelationshipCategory('nonsense')).toBe(
      RelationshipCategory.Custom
    );
    expect(normalizeRelationshipCategory(undefined)).toBe(
      RelationshipCategory.Custom
    );
  });

  it('returns the same type object when nothing changes', () => {
    const type = {
      id: 't',
      name: 'Friend of',
      inverseLabel: 'Friend of',
      showInverse: true,
      category: RelationshipCategory.Social,
      isBuiltIn: false,
      sourceEndpoint: { allowedSchemas: [] },
      targetEndpoint: { allowedSchemas: [] },
    } as RelationshipTypeDefinition;
    expect(withNormalizedCategory(type)).toBe(type);
    expect(withNormalizedCategory({ ...type, icon: 'swords' }).icon).toBe(
      'sports_martial_arts'
    );
    expect(
      withNormalizedCategory({
        ...type,
        category: 'SOCIAL' as RelationshipCategory,
      }).category
    ).toBe(RelationshipCategory.Social);
  });
});
