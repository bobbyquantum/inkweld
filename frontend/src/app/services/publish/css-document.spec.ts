import {
  createDefaultPublishStyles,
  type PublishStyles,
} from '@models/publish-style';
import { describe, expect, it } from 'vitest';

import { styleRules, styleSelectors } from '../../../testing/style-rules';
import { documentRules } from './css-document';
import { type CssTarget, ebook, webPage } from './css-style';
import { PublishStyleResolverService } from './publish-style-resolver.service';

const resolver = new PublishStyleResolverService();

type Change = (styles: PublishStyles) => void;

/** What the rules for documents say about a selector. */
function rulesFor(
  targetOf: (styles: PublishStyles) => CssTarget,
  change: Change = () => undefined
): (selector: string) => string {
  const styles = createDefaultPublishStyles();
  change(styles);
  return styleRules(
    documentRules(
      {
        node: key => resolver.resolveNode(styles, key),
        mark: key => resolver.resolveMark(styles, key),
      },
      targetOf(styles)
    )
  );
}

const onWebPage = (change?: Change) =>
  rulesFor(styles => webPage(resolver.resolveBaseText(styles)), change);
const inEbook = (change?: Change, direction: 'ltr' | 'rtl' = 'ltr') =>
  rulesFor(
    styles => ebook(resolver.resolveBaseText(styles), direction),
    change
  );

const both = [
  ['on a web page', onWebPage],
  ['in an e-book', inEbook],
] as const;

describe('documentRules', () => {
  describe.each(both)('paragraphs %s', (_, rules) => {
    const paragraph = '.ink-doc-paragraph';
    const next = `${paragraph} + ${paragraph}`;

    it('move their first line in', () => {
      expect(rules()(paragraph)).toContain('text-indent: 1.25em;');
    });

    it.each(['.ink-doc-blockquote', '.ink-doc-list-item'])(
      'do so in %s only from the second one on',
      block => {
        const of = rules();
        expect(of(`${block} ${paragraph}`)).toBe('text-indent: 0;');
        expect(of(`${block} ${next}`)).toBe('text-indent: 1.25em;');
      }
    );

    it('never do so in the cell of a table', () => {
      const of = rules();
      expect(of(`.ink-doc-table ${paragraph}`)).toBe('text-indent: 0;');
      expect(of(`.ink-doc-table ${next}`)).toBe('');
    });

    it.each(['.ink-doc-pictures', '.ink-doc-align-center'])(
      'do not with %s, which would be off the middle, wherever they are',
      only => {
        const of = rules();
        expect(of(`${paragraph}${only}`)).toBe('text-indent: 0;');
        expect(of(`${next}${only}`)).toBe('text-indent: 0;');
      }
    );

    it('have a quotation of their own indent if the plan says so', () => {
      const of = rules(styles => {
        styles.nodes.blockquote = { text: { firstLineIndent: 3 } };
      });
      expect(of(`.ink-doc-blockquote ${next}`)).toBe('text-indent: 3em;');
      expect(of('.ink-doc-blockquote')).not.toContain('text-indent');
    });

    it('have no indent in a quotation that stands in the middle', () => {
      const of = rules(styles => {
        styles.nodes.blockquote = {
          text: { align: 'center', firstLineIndent: 2 },
        };
      });
      expect(of(`.ink-doc-blockquote ${next}`)).toBe('text-indent: 0em;');
    });

    it('need no rules about it in a book without an indent', () => {
      const of = rules(styles => {
        styles.baseText.firstLineIndent = 0;
      });
      expect(of(paragraph)).not.toContain('text-indent');
      expect(of(`.ink-doc-blockquote ${paragraph}`)).toBe('');
      expect(of(`.ink-doc-list-item ${next}`)).toBe('');
      expect(of(`${paragraph}.ink-doc-pictures`)).toBe('');
    });
  });

  describe('headings', () => {
    it.each(both)(
      'always say how large and how bold they are %s',
      (_, rules) => {
        const of = rules();
        for (let level = 1; level <= 6; level++) {
          expect(of(`.ink-doc-heading-${level}`)).toMatch(
            /font-size: .*font-weight: .*font-style: /
          );
        }
      }
    );

    it('have room around them that grows with the text of an e-book', () => {
      const change: Change = styles => {
        styles.nodes.heading2 = {
          text: { fontSize: 22 },
          box: { marginTop: 33, marginBottom: 11 },
        };
      };
      expect(onWebPage(change)('.ink-doc-heading-2')).toContain(
        'margin-top: 33pt; margin-bottom: 11pt;'
      );
      expect(inEbook(change)('.ink-doc-heading-2')).toContain(
        'margin-top: 1.5em; margin-bottom: 0.5em;'
      );
    });
  });

  describe('quotations', () => {
    it.each(both)('are in italics %s, as in the PDF', (_, rules) => {
      expect(rules()('.ink-doc-blockquote')).toContain('font-style: italic;');
    });

    it('do not get smaller within each other in an e-book', () => {
      const smaller: Change = styles => {
        styles.nodes.blockquote = { text: { fontSize: 9 } };
      };
      const nested = '.ink-doc-blockquote .ink-doc-blockquote';
      const of = inEbook(smaller);
      expect(of('.ink-doc-blockquote')).toContain('font-size: 0.818em;');
      expect(of(nested)).toBe('font-size: 1em;');
      expect(onWebPage(smaller)(nested)).toBe('');
    });
  });

  describe('code', () => {
    it('can be moved sideways on a web page, and goes on below in an e-book', () => {
      const web = onWebPage()('.ink-doc-code-block');
      expect(web).toContain('white-space: pre; overflow-x: auto;');
      const book = inEbook()('.ink-doc-code-block');
      expect(book).toContain('white-space: pre-wrap;');
      expect(book).toContain('overflow-wrap: break-word;');
      expect(book).not.toContain('overflow-x');
    });

    it.each(both)('has the font of its style %s', (_, rules) => {
      // A browser would give the element within it one of its own.
      const of = rules(styles => {
        styles.nodes.codeBlock = { text: { font: 'sansClean' } };
      });
      expect(of('.ink-doc-code-block')).toContain('"Source Sans 3"');
      expect(of('.ink-doc-code-block code')).toBe('font-family: inherit;');
    });
  });

  describe('lines', () => {
    it.each(both)(
      'are thin and grey %s, for a break between chapters too',
      (_, rules) => {
        const of = rules();
        const line = 'height: 0; border: 0; border-top: 1px solid #999999;';
        expect(of('.ink-doc-horizontal-rule')).toContain(line);
        expect(of('.ink-chapter-break')).toBe(of('.ink-doc-horizontal-rule'));
      }
    );

    it.each(both)('have the room of their style around them %s', (_, rules) => {
      const of = rules(styles => {
        styles.nodes.horizontalRule = {
          box: { marginTop: 22, marginBottom: 11 },
        };
      });
      expect(of('.ink-doc-horizontal-rule')).toMatch(
        /margin-top: (?:22pt|2em); margin-bottom: (?:11pt|1em);$/
      );
    });
  });

  describe('pictures', () => {
    it.each(both)(
      'stand in the middle %s, with the room of their style',
      (_, rules) => {
        const of = rules(styles => {
          styles.nodes.image = { box: { marginTop: 11, borderWidth: 1 } };
        });
        expect(of('.ink-doc-pictures')).toMatch(
          /text-align: center; margin-top: (?:11pt|1em);/
        );
        // One within a line has a border too, but no room above and below it.
        expect(of('.ink-doc-image')).toBe('border: 1pt solid #888888;');
      }
    );

    it('leave the colour of a note about a missing one to the reading app', () => {
      expect(onWebPage()('.ink-doc-image-missing')).toContain(
        'color: #666666;'
      );
      expect(inEbook()('.ink-doc-image-missing')).not.toContain(' color:');
    });
  });

  describe('tables', () => {
    it.each(both)(
      'have bold headers that begin like other lines %s',
      (_, rules) => {
        expect(rules()('.ink-doc-table-header')).toMatch(
          /font-weight: bold; text-align: .*start;/
        );
      }
    );

    it('can be moved sideways in a box on a web page', () => {
      expect(onWebPage()('.ink-doc-table-box')).toContain('overflow-x: auto;');
      expect(inEbook()('.ink-doc-table-box')).toBe('');
    });

    it('may divide long words in an e-book, to fit on the page', () => {
      expect(inEbook()('.ink-doc-table')).toContain(' hyphens: auto;');
      expect(onWebPage()('.ink-doc-table')).not.toContain('hyphens');
    });

    it.each(both)(
      'have no room below the last text of a cell %s',
      (_, rules) => {
        const of = rules();
        expect(of('.ink-doc-table .ink-doc-paragraph:last-child')).toBe(
          'margin-bottom: 0;'
        );
        expect(of('.ink-doc-table .ink-doc-pictures')).toBe(
          'margin-top: 0; margin-bottom: 0;'
        );
      }
    );
  });

  describe('what the writer has set', () => {
    it.each(both)(
      'puts lines where the toolbar has put them %s',
      (_, rules) => {
        const of = rules();
        for (const side of ['left', 'center', 'right', 'justify']) {
          expect(of(`.ink-doc-align-${side}`)).toBe(`text-align: ${side};`);
        }
      }
    );

    it('moves a block of a web page in from where its lines begin', () => {
      const of = onWebPage();
      expect(of('.ink-doc-indent-1')).toBe('margin-inline-start: 2em;');
      expect(of('.ink-doc-indent-8')).toBe('margin-inline-start: 16em;');
      expect(of('.ink-doc-indent-9')).toBe('');
    });

    it.each([
      ['ltr', 'left'],
      ['rtl', 'right'],
    ] as const)(
      'moves a block of an e-book that is %s in from the %s',
      (direction, start) => {
        const of = inEbook(undefined, direction);
        expect(of('.ink-doc-indent-2')).toBe(`margin-${start}: 4em;`);
      }
    );
  });

  describe.each([
    ['ltr', 'left', 'right', 'rtl'],
    ['rtl', 'right', 'left', 'ltr'],
  ] as const)(
    'a block that runs the other way than its e-book, which is %s,',
    (direction, start, end, other) => {
      const turned = (selector: string, change?: Change) =>
        inEbook(styles => {
          styles.baseText.fontSize = 10;
          change?.(styles);
        }, direction)(`${selector}[dir="${other}"]`);

      it('has what stands beside it on the other side', () => {
        expect(
          turned('.ink-doc-blockquote', ({ nodes }) => {
            nodes.blockquote = { box: { marginLeft: 24, marginRight: 18 } };
          })
        ).toBe(
          `margin-${start}: 1.8em; margin-${end}: 2.4em; ` +
            `padding-${start}: 0; padding-${end}: 1.2em;`
        );
        expect(
          turned('.ink-doc-bullet-list', ({ nodes }) => {
            nodes.bulletList = { box: { marginLeft: 18 } };
          })
        ).toBe(`margin-${start}: 0; margin-${end}: 1.8em;`);
      });

      it('is moved in from the other side', () => {
        expect(turned('.ink-doc-indent-2')).toBe(
          `margin-${start}: 0; margin-${end}: 4em;`
        );
      });

      // For e-readers that don't know where the lines of a text begin.
      it('begins its lines there if its style puts them where they begin', () => {
        expect(turned('.ink-doc-heading-2')).toBe(
          `text-align: ${end}; text-align: start;`
        );
        expect(
          turned('.ink-doc-heading-2', ({ nodes }) => {
            nodes.heading2 = { text: { align: 'center' } };
          })
        ).toBe('');
        for (const part of ['table', 'table-cell', 'table-header']) {
          expect(turned(`.ink-doc-${part}`)).toBe(
            `text-align: ${end}; text-align: start;`
          );
        }
      });

      it('stays as it is where both sides are alike', () => {
        expect(turned('.ink-doc-paragraph')).toBe('');
        expect(
          turned('.ink-doc-paragraph', ({ nodes }) => {
            nodes.paragraph = { box: { marginLeft: 9, marginRight: 9 } };
          })
        ).toBe('');
      });

      it('has its lines where the toolbar has put them, and its pictures in the middle', () => {
        for (const side of ['left', 'center', 'right', 'justify']) {
          expect(turned(`.ink-doc-align-${side}`)).toBe(`text-align: ${side};`);
        }
        expect(turned('.ink-doc-pictures')).toContain('text-align: center;');
      });
    }
  );

  // What stands in such a block can be the one that turns back.
  it('looks at the direction of a block itself, and only in e-books', () => {
    const styles = createDefaultPublishStyles();
    const text = resolver.resolveBaseText(styles);
    const selectors = (target: CssTarget) =>
      styleSelectors(
        documentRules(
          {
            node: key => resolver.resolveNode(styles, key),
            mark: key => resolver.resolveMark(styles, key),
          },
          target
        )
      ).filter(selector => selector.includes('[dir='));
    for (const selector of selectors(ebook(text, 'ltr'))) {
      expect(selector).toMatch(/^\.ink-doc-[\w-]+\[dir="rtl"\]$/);
    }
    expect(selectors(ebook(text, 'ltr'))).not.toHaveLength(0);
    expect(selectors(webPage(text))).toEqual([]);
  });

  describe('marks', () => {
    it.each(both)('look like what they are called %s', (_, rules) => {
      const of = rules();
      expect(of('.ink-mark-bold')).toBe('font-weight: 700;');
      expect(of('.ink-mark-italic')).toBe('font-style: italic;');
      expect(of('.ink-mark-underline')).toBe('text-decoration: underline;');
      expect(of('.ink-mark-strike')).toBe('text-decoration: line-through;');
      expect(of('.ink-mark-code')).toMatch(/^font-family: .*monospace;$/);
    });

    it.each(both)(
      'raise and lower small letters without pushing the lines apart %s',
      (_, rules) => {
        const of = rules(styles => {
          styles.baseText.fontSize = 12;
        });
        const small = 'font-size: 0.75em; line-height: 0;';
        expect(of('.ink-mark-superscript')).toBe(small);
        expect(of('.ink-mark-subscript')).toBe(small);
      }
    );

    it('show a link in blue on a web page, and in the text of an e-book by a line', () => {
      expect(onWebPage()('.ink-mark-link')).toBe(
        'text-decoration: underline; color: #1a5fb4;'
      );
      expect(inEbook()('.ink-mark-link')).toBe(
        'text-decoration: underline; color: inherit;'
      );
    });

    it('keep a highlighted text of an e-book dark at night, but not one that has a colour', () => {
      const of = inEbook();
      expect(of('.ink-mark-highlight')).toBe('color: #111111;');
      expect(of('.ink-mark-color .ink-mark-highlight')).toBe('color: inherit;');
      expect(onWebPage()('.ink-mark-highlight')).toBe('');
    });
  });
});
