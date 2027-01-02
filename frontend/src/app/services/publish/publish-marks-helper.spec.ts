import { describe, expect, it } from 'vitest';

import { extendedSchema } from '../../components/element-ref/extended-schema';
import {
  canonicalMarkName,
  htmlElementOf,
  styledTypst,
} from './publish-marks-helper';

/** The styles that the editor can give a text, and what prints them. */
const STYLES = [
  ['strong', 'bold', 'strong', 'strong'],
  ['em', 'italic', 'em', 'emph'],
  ['u', 'underline', 'u', 'underline'],
  ['s', 'strike', 's', 'strike'],
  ['sub', 'subscript', 'sub', 'sub'],
  ['sup', 'superscript', 'sup', 'super'],
] as const;

describe('publish-marks-helper', () => {
  it.each(STYLES)(
    'should print the style "%s" of the editor',
    (mark, name, element, typst) => {
      expect(canonicalMarkName(mark)).toBe(name);
      expect(htmlElementOf(mark)).toEqual({
        name: element,
        attributes: ` class="ink-mark-${name}"`,
      });
      expect(styledTypst('word', mark)).toBe(`#${typst}[word];`);
    }
  );

  it.each(STYLES)(
    'should print the same for "%s" and its name in the style of a book',
    (mark, name) => {
      expect(htmlElementOf(name)).toEqual(htmlElementOf(mark));
      expect(styledTypst('word', name)).toBe(styledTypst('word', mark));
    }
  );

  it('should know every style that the editor has', () => {
    // Colours are left out on purpose. A link, code in Typst and what only the
    // writer sees are not styles of this kind: the generators care for them.
    const others = [
      'auto_review',
      'code',
      'comment',
      'link',
      'text_background_color',
      'text_color',
    ];
    const known = STYLES.map(([mark]) => mark);

    expect(new Set(Object.keys(extendedSchema.marks))).toEqual(
      new Set([...others, ...known])
    );
  });

  it('should print code as such on a web page', () => {
    expect(htmlElementOf('code')).toEqual({
      name: 'code',
      attributes: ' class="ink-mark-code"',
    });
  });

  it.each(['comment', 'text_color', 'constructor'])(
    'should leave the text alone for the mark "%s"',
    mark => {
      expect(htmlElementOf(mark)).toBeUndefined();
      expect(styledTypst('word', mark)).toBe('word');
    }
  );
});
