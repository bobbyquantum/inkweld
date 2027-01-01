import { describe, expect, it } from 'vitest';

import { type PdfImageAsset } from './pdf-image-assets';
import { fitsInLine, typstLinePicture, typstPicture } from './typst-picture';

const WOOD: PdfImageAsset = { path: '/i/wood.jpg', width: 800, height: 800 };
const ICON: PdfImageAsset = { path: '/i/icon.png', width: 24, height: 24 };
/** A drawing that doesn't say how large it is. */
const DRAWING: PdfImageAsset = { path: '/i/map.svg' };

describe('typstPicture', () => {
  it('prints a picture in its own size, 96 pixels to the inch', () => {
    expect(typstPicture(ICON)).toBe(
      '#doc-picture("/i/icon.png", width: 18pt, most: 70%)'
    );
  });

  it.each([
    ['a landscape', 1200, 800, '100%'],
    ['a square', 800, 800, '70%'],
    ['a portrait', 600, 900, '55%'],
  ])(
    'gives %s no more than its part of the column',
    (_, width, height, most) => {
      expect(typstPicture({ path: '/a.png', width, height })).toContain(
        `most: ${most}`
      );
    }
  );

  it('prints a drawing without a size at a width that fits any shape', () => {
    expect(typstPicture(DRAWING)).toBe('#doc-picture("/i/map.svg", most: 80%)');
  });

  it.each([['297px'], ['297'], [297], [' 297px ']])(
    'prints the width that the writer pulled it to: %o',
    width => {
      expect(typstPicture(WOOD, { width })).toBe(
        '#doc-picture("/i/wood.jpg", width: 222.75pt)'
      );
      expect(typstPicture(DRAWING, { width })).toContain('width: 222.75pt');
    }
  );

  it.each([['50%'], ['auto'], ['0'], ['-3px'], [null], [{}]])(
    'goes by the picture itself for a width such as %o',
    width => {
      expect(typstPicture(WOOD, { width })).toBe(typstPicture(WOOD));
    }
  );

  it('takes the side and the part of the column it is given', () => {
    expect(typstPicture(ICON, {}, { side: 'right', share: '100%' })).toBe(
      '#doc-picture("/i/icon.png", width: 18pt, most: 100%, side: right)'
    );
    expect(typstPicture(ICON, {}, { side: 'center' })).toBe(typstPicture(ICON));
  });

  it('prints the title below and hands the description to screen readers', () => {
    expect(
      typstPicture(DRAWING, { alt: 'Map of "Sal"', title: '1. *Saltmere*' })
    ).toBe(
      String.raw`#doc-picture("/i/map.svg", most: 80%, alt: "Map of \"Sal\"", caption: [1\. \*Saltmere\*])`
    );
    expect(typstPicture(DRAWING, { alt: ' ', title: '' })).toBe(
      typstPicture(DRAWING)
    );
  });
});

describe('typstLinePicture', () => {
  it('ends the call, so that a bracket behind it is text', () => {
    expect(typstLinePicture(ICON, { alt: 'Seal' })).toBe(
      '#box(image("/i/icon.png", width: 18pt, alt: "Seal"));'
    );
  });
});

describe('fitsInLine', () => {
  it.each([
    ['an icon', ICON, undefined, true],
    ['a photo', WOOD, undefined, false],
    ['a photo that was pulled small', WOOD, '40px', true],
    ['an icon that was pulled large', ICON, '300px', false],
    ['a wide ornament', { path: '', width: 130, height: 20 }, undefined, true],
    ['a rule', { path: '', width: 140, height: 4 }, undefined, false],
    ['a stamp', { path: '', width: 60, height: 60 }, undefined, false],
    ['a drawing without a size', DRAWING, '20px', false],
  ])('tells whether %s stays in the text', (_, asset, width, expected) => {
    expect(fitsInLine(asset, { width })).toBe(expected);
  });
});
