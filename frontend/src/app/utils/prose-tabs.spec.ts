import { undo } from '@components/editor-history';
import { proseTabFragmentName } from '@inkweld/project-library';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { linesIn, OpenChapter } from '../../testing/open-chapter';
import {
  countProseTabWords,
  proseTabHasContent,
  readProseTabs,
  restoreProseTabs,
  writeProseTabs,
  writtenProseTabKeys,
} from './prose-tabs';

const paragraph = (text: string) => `<paragraph>${text}</paragraph>`;

/** A copy of `ydoc` that has only read its stored state, as a reload does. */
function reload(ydoc: Y.Doc): Y.Doc {
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(ydoc));
  return copy;
}

describe('prose tabs', () => {
  it('reads back what was written, by tab key', () => {
    const ydoc = new Y.Doc();
    const tabs = {
      journal: paragraph('Day one'),
      'odd key#/': paragraph('Kept'),
    };
    writeProseTabs(ydoc, tabs);

    expect(readProseTabs(ydoc)).toEqual(tabs);
  });

  it('finds tabs in a document that has only been loaded', () => {
    const ydoc = new Y.Doc();
    ydoc.getMap('worldbuilding').set('name', 'Mira');
    ydoc.getXmlFragment('prosemirror');
    writeProseTabs(ydoc, { journal: paragraph('Day one') });

    const loaded = reload(ydoc);
    expect(writtenProseTabKeys(loaded)).toEqual(['journal']);
    expect(readProseTabs(loaded)).toEqual({ journal: paragraph('Day one') });
  });

  it('leaves out a tab that was opened but never written in', () => {
    const ydoc = new Y.Doc();
    ydoc.getXmlFragment('prose:journal');

    expect(readProseTabs(ydoc)).toEqual({});
  });

  it('writes only the tabs it is given', () => {
    const ydoc = new Y.Doc();
    writeProseTabs(ydoc, { a: paragraph('A'), b: paragraph('B') });
    writeProseTabs(ydoc, { b: paragraph('New B'), c: 42 });

    expect(readProseTabs(ydoc)).toEqual({
      a: paragraph('A'),
      b: paragraph('New B'),
    });
  });

  it('restores to exactly the given tabs', () => {
    const ydoc = new Y.Doc();
    writeProseTabs(ydoc, { a: paragraph('A'), later: paragraph('Later') });
    restoreProseTabs(ydoc, { a: paragraph('Old A'), gone: paragraph('Back') });

    expect(readProseTabs(ydoc)).toEqual({
      a: paragraph('Old A'),
      gone: paragraph('Back'),
    });
  });

  it('lets Undo bring back the text that a restore has replaced', () => {
    const ydoc = new Y.Doc();
    writeProseTabs(ydoc, { journal: paragraph('Day two') });
    const journal = ydoc.getXmlFragment(proseTabFragmentName('journal'));
    const view = new OpenChapter(journal).openEditor();

    restoreProseTabs(ydoc, { journal: paragraph('Day one') });
    expect(linesIn(view)).toEqual(['Day one']);

    undo(view);
    expect(linesIn(view)).toEqual(['Day two']);
  });

  it('tells an empty tab from one with something to read', () => {
    const ydoc = new Y.Doc();
    writeProseTabs(ydoc, {
      blank: '<paragraph></paragraph><paragraph> </paragraph>',
      text: paragraph('Hi'),
      picture: '<paragraph><image src="media:a"/></paragraph>',
      rule: '<horizontal_rule/>',
    });

    const filled = ['unknown', 'blank', 'text', 'picture', 'rule'].filter(key =>
      proseTabHasContent(ydoc, key)
    );
    expect(filled).toEqual(['text', 'picture', 'rule']);
  });

  it('counts the words of every tab', () => {
    const ydoc = new Y.Doc();
    expect(countProseTabWords(ydoc)).toBe(0);

    writeProseTabs(ydoc, {
      a: paragraph('one two') + paragraph('three'),
      b: paragraph('four'),
    });
    expect(countProseTabWords(ydoc)).toBe(4);
  });
});
