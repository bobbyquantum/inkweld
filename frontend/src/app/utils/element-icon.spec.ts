import { ElementType } from '@inkweld/index';
import { describe, expect, it } from 'vitest';

import { elementIcon } from './element-icon';

describe('elementIcon', () => {
  it.each([
    [ElementType.Folder, 'folder'],
    [ElementType.Item, 'description'],
    [ElementType.Worldbuilding, 'category'],
    [ElementType.RelationshipChart, 'hub'],
    [ElementType.Canvas, 'dashboard'],
    [ElementType.Timeline, 'timeline'],
  ])('has an icon for %s', (type, icon) => {
    expect(elementIcon({ type })).toBe(icon);
  });

  it("uses a scene's own icon, and a schema's for worldbuilding", () => {
    const metadata = { icon: 'auto_stories' };
    expect(elementIcon({ type: ElementType.Item, metadata })).toBe(
      'auto_stories'
    );
    expect(
      elementIcon({ type: ElementType.Worldbuilding, metadata }, 'person')
    ).toBe('person');
  });
});
