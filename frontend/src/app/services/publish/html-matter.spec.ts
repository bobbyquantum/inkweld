import {
  BackmatterType,
  type FrontmatterItem,
  FrontmatterType,
  type PublishMetadata,
  PublishPlanItemType,
} from '@models/publish-plan';
import { describe, expect, it } from 'vitest';

import { copyrightHtml, matterHtml, titlePageHtml } from './html-matter';

const BOOK: PublishMetadata = {
  title: 'Salt & Tar',
  author: 'Jane Doe',
  language: 'en',
  keywords: [],
};

/** The texts of a page with the classes of their elements, in their order. */
function linesOf(html: string): [string, string | null][] {
  const page = document.createElement('div');
  page.innerHTML = html;
  return Array.from(
    page.querySelectorAll('section > *'),
    line => [line.className, line.textContent] as [string, string | null]
  );
}

describe('titlePageHtml', () => {
  it('has a line for each thing that the plan says about the book', () => {
    const html = titlePageHtml(
      { ...BOOK, subtitle: 'A story <of> the sea' },
      'ltr',
      { series: 'The Harbour Books, Book 2' }
    );
    expect(linesOf(html)).toEqual([
      ['title', 'Salt & Tar'],
      ['subtitle', 'A story <of> the sea'],
      ['author', 'Jane Doe'],
      ['series', 'The Harbour Books, Book 2'],
    ]);
  });

  it('leaves no empty lines for what the plan does not say', () => {
    const html = titlePageHtml({ ...BOOK, author: '' }, 'ltr', {
      cover: null,
      series: '',
      description: '',
    });
    expect(linesOf(html)).toEqual([['title', 'Salt & Tar']]);
  });

  it('puts the cover first', () => {
    const html = titlePageHtml(BOOK, 'ltr', { cover: 'a"b.jpg' });
    const page = document.createElement('div');
    page.innerHTML = html;
    const cover = page.querySelector('section > :first-child');
    expect(cover?.className).toBe('cover-image');
    expect(cover?.getAttribute('src')).toBe('a"b.jpg');
    expect(cover?.getAttribute('alt')).toBe('Cover');
  });

  it('keeps the paragraphs and the lines of a description', () => {
    const html = titlePageHtml(BOOK, 'ltr', {
      description: 'One.\nTwo.\n\nThree.',
    });
    expect(html).toContain(
      '<div class="description"><p class="ink-doc-paragraph">One.<br />Two.</p>\n<p class="ink-doc-paragraph">Three.</p></div>'
    );
  });

  it('says for each line whether it runs the other way', () => {
    const html = titlePageHtml(
      { ...BOOK, title: 'מלח', subtitle: 'Salt', author: 'עדה' },
      'ltr'
    );
    expect(html).toContain('<h1 class="title"><span dir="rtl">מלח</span></h1>');
    expect(html).toContain('<p class="subtitle">Salt</p>');
    expect(html).toContain('<p class="author"><span dir="rtl">עדה</span></p>');
  });
});

describe('copyrightHtml', () => {
  it('has a paragraph for each line', () => {
    const html = copyrightHtml(
      { ...BOOK, publisher: 'Small Press', isbn: '9783161484100' },
      'ltr'
    );
    const lines = linesOf(html).map(([, text]) => text);
    expect(html.startsWith('<section class="copyright">')).toBe(true);
    expect(lines[0]).toMatch(/^Copyright © .*Jane Doe$/);
    expect(lines).toContain('Published by Small Press');
    expect(lines).toContain('ISBN: 9783161484100');
  });

  it('turns the lines that run the other way', () => {
    const html = copyrightHtml({ ...BOOK, copyright: 'כל הזכויות' }, 'ltr');
    expect(html).toContain('<p><span dir="rtl">כל הזכויות</span></p>');
    expect(html).not.toContain('<span dir="ltr">');
  });
});

describe('matterHtml', () => {
  const foreword = {
    type: PublishPlanItemType.Frontmatter,
    contentType: FrontmatterType.Custom,
  } as FrontmatterItem;

  it('has the text of the book under a title', () => {
    expect(
      matterHtml(
        foreword,
        { title: 'Foreword', heading: 'Foreword', text: 'One.\n\nTwo.' },
        'ltr'
      )
    ).toBe(
      [
        '<section class="ink-frontmatter ink-frontmatter-custom">',
        '<h2 class="ink-frontmatter-title">Foreword</h2>',
        '<p class="ink-doc-paragraph">One.</p>',
        '<p class="ink-doc-paragraph">Two.</p>',
        '</section>',
      ].join('\n')
    );
  });

  it('turns a title that runs the other way', () => {
    const page = { title: 'פתח דבר', heading: 'פתח דבר', text: 'One.' };
    expect(matterHtml(foreword, page, 'ltr')).toContain(
      '<h2 class="ink-frontmatter-title"><span dir="rtl">פתח דבר</span></h2>'
    );
  });

  it('has no title where there is none', () => {
    expect(
      linesOf(
        matterHtml(
          foreword,
          { title: 'Dedication', heading: null, text: 'For Anna' },
          'ltr'
        )
      )
    ).toEqual([['ink-doc-paragraph', 'For Anna']]);
  });

  it('has classes of its own after the book', () => {
    const html = matterHtml(
      {
        id: 'b',
        type: PublishPlanItemType.Backmatter,
        contentType: BackmatterType.Glossary,
      },
      { title: 'Glossary', heading: 'Glossary', text: 'Tar: black' },
      'ltr'
    );
    expect(html).toContain('class="ink-backmatter ink-backmatter-glossary"');
    expect(html).toContain('<h2 class="ink-backmatter-title">Glossary</h2>');
  });

  it('writes the kind of a page as part of a class only if it is one', () => {
    const item = { ...foreword, contentType: 'x"><b>' as FrontmatterType };
    const html = matterHtml(
      item,
      { title: 'A', heading: null, text: 'A' },
      'ltr'
    );
    expect(html).not.toContain('<b>');
  });
});
