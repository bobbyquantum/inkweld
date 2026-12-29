import { type BoxStyle, type TextStyle } from '@models/publish-style';
import { describe, expect, it } from 'vitest';

import {
  bookDeclarations,
  borderDeclarations,
  boxDeclarations,
  cssLength,
  cssRule,
  ebook,
  fontFamily,
  frameDeclarations,
  marginDeclarations,
  markDeclarations,
  textColor,
  textDeclarations,
  titleDeclarations,
  webPage,
} from './css-style';

const BOOK: TextStyle = {
  font: 'serifClassic',
  fontSize: 12,
  weight: 'normal',
  style: 'normal',
  lineHeight: 1.5,
  align: 'justify',
  color: '#111111',
  firstLineIndent: 1.25,
};

const web = webPage(BOOK);
const book = ebook(BOOK, 'ltr');

describe('cssRule', () => {
  it('puts what it has to say about its selectors on one line', () => {
    expect(cssRule(['.a', '.b'], ['margin: 0;', ''], 'color: red;')).toBe(
      '.a, .b { margin: 0; color: red; }'
    );
  });

  it('is nothing without something to say', () => {
    expect(cssRule('.a', '', [])).toBe('');
  });
});

describe('cssLength', () => {
  it('is in points on a web page, and a part of the text in an e-book', () => {
    expect(cssLength(24, web)).toBe('24pt');
    expect(cssLength(24, book)).toBe('2em');
  });

  it('goes by the size of the text at its place', () => {
    expect(cssLength(24, web, { fontSize: 18 })).toBe('24pt');
    expect(cssLength(24, book, { fontSize: 18 })).toBe('1.333em');
  });

  it('has no unit where it is nothing', () => {
    expect(cssLength(0, web)).toBe('0');
    expect(cssLength(0, book)).toBe('0');
  });

  it.each([undefined, 0, -3, 'large'])(
    'takes the usual 11 points for a book with the size %s',
    fontSize => {
      const plan = { ...BOOK, fontSize: fontSize as number };
      expect(cssLength(22, ebook(plan, 'ltr'))).toBe('2em');
    }
  );
});

describe('textDeclarations', () => {
  it('says only what is different from the text of the book', () => {
    const quotation: TextStyle = {
      ...BOOK,
      style: 'italic',
      lineHeight: 1.2,
      firstLineIndent: 0,
    };
    expect(textDeclarations(quotation, web)).toEqual([
      'font-style: italic;',
      'line-height: 1.2;',
    ]);
  });

  it('has the page give nobody an indent, which only paragraphs have', () => {
    expect(textDeclarations(BOOK, web)).toEqual(['text-indent: 1.25em;']);
    expect(bookDeclarations(web).join(' ')).not.toContain('text-indent');
    expect(bookDeclarations(book).join(' ')).not.toContain('text-indent');
  });

  it('says everything that a style can say about a text', () => {
    const style: TextStyle = {
      font: 'mono',
      fontSize: 18,
      weight: 'semibold',
      style: 'italic',
      lineHeight: 1.1,
      letterSpacing: 0.15,
      align: 'center',
      transform: 'uppercase',
      decoration: 'underline',
      color: '#aa0000',
      firstLineIndent: 2,
    };
    const both = [
      `font-family: ${fontFamily('mono')};`,
      'font-weight: 600;',
      'font-style: italic;',
      'line-height: 1.1;',
      'letter-spacing: 0.15em;',
      'text-align: center;',
      'text-transform: uppercase;',
      'text-decoration: underline;',
      'color: #aa0000;',
      'text-indent: 2em;',
    ];
    expect(new Set(textDeclarations(style, web))).toEqual(
      new Set([...both, 'font-size: 18pt;'])
    );
    expect(new Set(textDeclarations(style, book))).toEqual(
      new Set([...both, 'font-size: 1.5em;'])
    );
  });

  it('has lines begin at the start for a style that says left', () => {
    const left: TextStyle = { align: 'left' };
    expect(textDeclarations(left, web)).toEqual(['text-align: start;']);
    // Older e-readers don't know `start`, and go by the declaration before it.
    expect(textDeclarations(left, book)).toEqual([
      'text-align: left; text-align: start;',
    ]);
    expect(textDeclarations(left, ebook(BOOK, 'rtl'))).toEqual([
      'text-align: right; text-align: start;',
    ]);
  });

  it('says nothing for a value that is not one of its kind', () => {
    const wrong = {
      font: 'comic',
      fontSize: '1px;} body {',
      weight: 'heavy',
      style: 'red}</style>',
      lineHeight: '2',
      letterSpacing: {},
      align: 'left;color:red',
      transform: 'x',
      decoration: 'x',
      color: 'red;} body { display: none',
      firstLineIndent: '3em',
    } as unknown as TextStyle;
    expect(textDeclarations(wrong, web)).toEqual([
      `font-family: ${fontFamily('serifClassic')};`,
      'font-weight: 400;',
    ]);
  });
});

describe('titleDeclarations', () => {
  it('always says size, weight and slant, or a browser would choose them', () => {
    const title: TextStyle = { ...BOOK, firstLineIndent: 0 };
    expect(titleDeclarations(title, web)).toEqual([
      'font-size: 12pt;',
      'font-weight: 400;',
      'font-style: normal;',
    ]);
    expect(titleDeclarations(title, book)).toEqual([
      'font-size: 1em;',
      'font-weight: 400;',
      'font-style: normal;',
    ]);
  });
});

describe('bookDeclarations', () => {
  it('gives a web page the text of the plan', () => {
    expect(bookDeclarations(web)).toEqual([
      `font-family: ${fontFamily('serifClassic')};`,
      'font-size: 12pt;',
      'font-weight: 400;',
      'font-style: normal;',
      'line-height: 1.5;',
      'text-align: justify;',
      'color: #111111;',
    ]);
  });

  it.each([9, 11, 12])(
    'leaves the size of an e-book in %s points to its reader',
    fontSize => {
      const all = bookDeclarations(ebook({ ...BOOK, fontSize }, 'ltr'));
      expect(all.join(' ')).not.toContain('font-size');
    }
  );

  it.each([
    [14, '117%'],
    [18, '150%'],
  ])('makes large print of %s points %s of that size', (fontSize, size) => {
    expect(bookDeclarations(ebook({ ...BOOK, fontSize }, 'ltr'))).toContain(
      `font-size: ${size};`
    );
  });
});

describe('markDeclarations', () => {
  it('sizes a part of a line by the text that it stands in', () => {
    const small: TextStyle = { fontSize: 9, weight: 'bold' };
    const expected = ['font-weight: 700;', 'font-size: 0.75em;'];
    expect(markDeclarations(small, web)).toEqual(expected);
    expect(markDeclarations(small, book)).toEqual(expected);
  });
});

describe('textColor', () => {
  it.each(['#111111', '#000', 'Black', '#444444', '#505050', '#33383a'])(
    'leaves %s to the reading app, which writes light on dark at night',
    color => {
      expect(textColor(color, book)).toBeUndefined();
      expect(textColor(color, web)).toBe(color);
    }
  );

  it.each(['#515151', '#300000', '#1a5fb4', 'navy', 'rgb(10, 20, 30)'])(
    'keeps %s, which somebody has chosen as a colour',
    color => {
      expect(textColor(color, book)).toBe(color);
      expect(textColor(color, web)).toBe(color);
    }
  );

  it('keeps black in a book whose text has a colour of its own', () => {
    const blue = ebook({ ...BOOK, color: '#003366' }, 'ltr');
    expect(textColor('#111111', blue)).toBe('#111111');
  });

  it('is nothing without a colour, or with something else', () => {
    expect(textColor(undefined, web)).toBeUndefined();
    expect(textColor('red;}', web)).toBeUndefined();
  });
});

describe('boxDeclarations', () => {
  const box: BoxStyle = {
    marginTop: 12,
    marginBottom: 0,
    marginLeft: 24,
    marginRight: 18,
    paddingLeft: 6,
    paddingRight: 3,
  };

  it('names the sides on which a line of a web page begins and ends', () => {
    expect(boxDeclarations(box, web)).toEqual([
      'margin-top: 12pt;',
      'margin-bottom: 0;',
      'margin-inline-start: 24pt;',
      'margin-inline-end: 18pt;',
      'padding-inline-start: 6pt;',
      'padding-inline-end: 3pt;',
    ]);
  });

  it.each([
    ['ltr', 'left', 'right'],
    ['rtl', 'right', 'left'],
  ] as const)(
    'has the sides of the book in an e-book that is %s',
    (direction, start, end) => {
      expect(boxDeclarations(box, ebook(BOOK, direction))).toEqual([
        'margin-top: 1em;',
        'margin-bottom: 0;',
        `margin-${start}: 2em;`,
        `margin-${end}: 1.5em;`,
        `padding-${start}: 0.5em;`,
        `padding-${end}: 0.25em;`,
      ]);
    }
  );

  it('measures by the text in the box', () => {
    const title: TextStyle = { fontSize: 24 };
    expect(marginDeclarations({ marginTop: 48 }, book, title)).toEqual([
      'margin-top: 2em;',
    ]);
  });

  it('is nothing for a style without a box', () => {
    expect(boxDeclarations(undefined, web)).toEqual([]);
  });
});

describe('frameDeclarations', () => {
  const panel: BoxStyle = {
    background: '#eeeeee',
    borderWidth: 1,
    borderColor: '#cccccc',
    borderRadius: 4,
  };

  it('draws the ground and the border of a web page', () => {
    expect(frameDeclarations(panel, web)).toEqual([
      'background: #eeeeee;',
      'border: 1pt solid #cccccc;',
      'border-radius: 4pt;',
    ]);
  });

  it('says in an e-book which colour is to be read on the ground', () => {
    expect(frameDeclarations(panel, book)).toEqual([
      'background: #eeeeee;',
      'color: #111111;',
      'border: 1pt solid #cccccc;',
    ]);
    const light: TextStyle = { color: '#ffeecc' };
    expect(frameDeclarations({ background: '#222222' }, book, light)).toContain(
      'color: #ffeecc;'
    );
  });
});

describe('borderDeclarations', () => {
  it('is nothing without a width', () => {
    expect(borderDeclarations('border', undefined, '#cccccc', web)).toEqual([]);
    expect(borderDeclarations('border', 0, '#cccccc', web)).toEqual([]);
  });

  it('is grey if no colour is chosen', () => {
    expect(borderDeclarations('border', 2, undefined, web)).toEqual([
      'border: 2pt solid #888888;',
    ]);
  });

  it('has the colour of the text if it is dark, so that it shows at night', () => {
    expect(borderDeclarations('border-bottom', 1, '#333333', book)).toEqual([
      'border-bottom: 1pt solid;',
    ]);
  });
});
