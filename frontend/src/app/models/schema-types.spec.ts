import { FieldType } from './schema-types';

describe('schema-types', () => {
  it('should keep the stored FieldType values', () => {
    expect(FieldType).toEqual({
      TEXT: 'text',
      TEXTAREA: 'textarea',
      NUMBER: 'number',
      DATE: 'date',
      SELECT: 'select',
      MULTISELECT: 'multiselect',
      ARRAY: 'array',
      CHECKBOX: 'checkbox',
      RELATIONSHIP: 'relationship',
    });
  });
});
