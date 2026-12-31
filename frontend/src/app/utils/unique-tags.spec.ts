import { readRows, writeRows } from '@inkweld/project-library';
import type { ElementTag, TagDefinition } from '@models/tag.model';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import {
  elementTagKey,
  uniqueElementTags,
  uniqueTagDefinitions,
} from './unique-tags';

describe('unique-tags', () => {
  it('keeps the first definition for each tag id', () => {
    const first: TagDefinition = {
      id: 't1',
      name: 'Hero',
      icon: 'star',
      color: '#DC143C',
    };
    const second: TagDefinition = { ...first, name: 'Lead' };
    const other: TagDefinition = { ...first, id: 't2', name: 'Draft' };
    expect(uniqueTagDefinitions([first, second, other])).toEqual([
      first,
      other,
    ]);
  });

  it('keeps one assignment per element and tag', () => {
    const a: ElementTag = {
      id: 'a1',
      elementId: 'e1',
      tagId: 't1',
      createdAt: 'x',
    };
    const twin: ElementTag = { ...a, id: 'a2' };
    const otherTag: ElementTag = { ...a, id: 'a3', tagId: 't2' };
    const otherElement: ElementTag = { ...a, id: 'a4', elementId: 'e2' };
    expect(uniqueElementTags([a, twin, otherTag, otherElement])).toEqual([
      a,
      otherTag,
      otherElement,
    ]);
  });

  describe('assignments of older builds, which name the document', () => {
    const bare: ElementTag = {
      id: 'a1',
      elementId: 'e1',
      tagId: 't1',
      createdAt: 'x',
    };
    const long: ElementTag = { ...bare, id: 'a2', elementId: 'ann:novel:e1' };

    it('are read with the id of the element', () => {
      expect(uniqueElementTags([long])).toEqual([{ ...long, elementId: 'e1' }]);
    });

    it('count as the same tag as one on the element', () => {
      expect(uniqueElementTags([bare, long])).toEqual([bare]);
    });

    it('are stored with the id of the element by the next write', () => {
      const array = new Y.Doc().getArray<ElementTag>('elementTags');
      const other: ElementTag = { ...long, id: 'a3', tagId: 't2' };
      array.push([bare, long, other]);

      writeRows(array, uniqueElementTags(array.toArray()), elementTagKey);

      expect(array).toHaveLength(2);
      expect(readRows(array)).toEqual([bare, { ...other, elementId: 'e1' }]);
    });
  });
});
