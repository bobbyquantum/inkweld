import { describe, expect, it } from 'vitest';

import { taggedElementId } from '../src';

describe('taggedElementId', () => {
  it('leaves a bare element id alone', () => {
    expect(taggedElementId('doc-chapter-1')).toBe('doc-chapter-1');
  });

  it('takes the element out of a document id', () => {
    expect(taggedElementId('alice:novel:doc-chapter-1')).toBe('doc-chapter-1');
  });

  it('gets past a row without an element id', () => {
    expect(taggedElementId(undefined as unknown as string)).toBeUndefined();
  });
});
