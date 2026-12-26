import { describe, expect, it } from 'vitest';

import {
  isWorldbuildingTabType,
  parseProseAddress,
  proseFragmentName,
  proseTabDocumentId,
  proseTabFragmentName,
  proseTabKeyOfFragment,
  worldbuildingTabType,
} from '../src';

describe('worldbuilding tabs', () => {
  it('reads a tab without a type as fields', () => {
    expect(worldbuildingTabType({})).toBe('fields');
  });

  it('reads the types it knows', () => {
    expect(worldbuildingTabType({ type: 'prose' })).toBe('prose');
    expect(worldbuildingTabType({ type: 'canvas' })).toBe('canvas');
  });

  it('reads a type from a newer version as fields', () => {
    expect(worldbuildingTabType({ type: 'timeline' })).toBe('fields');
    expect(isWorldbuildingTabType('timeline')).toBe(false);
    expect(isWorldbuildingTabType(undefined)).toBe(false);
  });

  it('never changes where prose is stored', () => {
    expect(proseTabFragmentName('backstory')).toBe('prose:backstory');
  });

  it('tells a prose tab’s fragment from any other', () => {
    expect(proseTabKeyOfFragment('prose:a:b')).toBe('a:b');
    expect(proseTabKeyOfFragment('prosemirror')).toBeNull();
    expect(proseTabKeyOfFragment('worldbuilding')).toBeNull();
  });

  it('names a document element’s own text', () => {
    const address = parseProseAddress('ann:book:el-1');
    expect(address).toEqual({ documentId: 'ann:book:el-1', tabKey: null });
    expect(proseFragmentName(address)).toBe('prosemirror');
  });

  it.each(['backstory', 'a#b', 'a:b/c', '100%', 'Стая'])(
    'reads back the tab key %j without adding a part to the id',
    (tabKey) => {
      const id = proseTabDocumentId('ann:book:el-1', tabKey);
      expect(id.split(':')).toHaveLength(3);
      const address = parseProseAddress(id);
      expect(address).toEqual({ documentId: 'ann:book:el-1', tabKey });
      expect(proseFragmentName(address)).toBe(`prose:${tabKey}`);
    },
  );

  it('keeps a key that was not encoded properly', () => {
    expect(parseProseAddress('ann:book:el-1#50%').tabKey).toBe('50%');
  });
});
