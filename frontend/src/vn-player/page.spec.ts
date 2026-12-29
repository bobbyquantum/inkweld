import { createNovelLook, designOf } from '@inkweld/visual-novel';
import { describe, expect, it } from 'vitest';

import {
  novelPage,
  type PageSetup,
  SETUP_ELEMENT_ID,
  STORY_ELEMENT_ID,
} from './page';
import { novel, p, STRINGS } from './testing';

const setup: PageSetup = {
  lang: 'en',
  strings: STRINGS,
  images: { 'media://cover.png': 'data:image/png;base64,AAAA' },
};

const parts = (script = '') => ({
  script,
  fonts: '@font-face{font-family:"vn-nunito";src:url(data:font/woff2;base64,)}',
});

const { story } = novel(
  { a: [p('One')] },
  { subtitle: 'A tale', author: 'Ann' }
);

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

/** Read embedded data the way the player's entry point does. */
function embedded(page: Document, id: string): unknown {
  return JSON.parse(page.getElementById(id)?.textContent ?? '');
}

describe('novelPage', () => {
  it('holds the story, the setup and the player', () => {
    const html = novelPage(story, setup, parts('play()'));
    const page = parse(html);
    expect(html).toMatch(/^<!doctype html>/);
    expect(page.documentElement.lang).toBe('en');
    expect(page.title).toBe('My novel');
    expect(page.querySelector('#novel')).not.toBeNull();
    expect(embedded(page, STORY_ELEMENT_ID)).toEqual(story);
    expect(embedded(page, SETUP_ELEMENT_ID)).toEqual(setup);
    expect(page.querySelector('script:not([type])')?.textContent).toBe(
      'play()'
    );
  });

  it('names author and subtitle only when there are any', () => {
    const content = (page: Document, name: string) =>
      page.querySelector(`meta[name="${name}"]`)?.getAttribute('content');
    const page = parse(novelPage(story, setup, parts()));
    expect(content(page, 'author')).toBe('Ann');
    expect(content(page, 'description')).toBe('A tale');
    const bare = parse(novelPage(novel({}).story, setup, parts()));
    expect(content(bare, 'author')).toBeUndefined();
    expect(content(bare, 'description')).toBeUndefined();
  });

  it('has the colours, lettering and styles of its theme only', () => {
    const look = designOf(createNovelLook('noir'));
    const html = novelPage({ ...story, look }, setup, parts());
    expect(
      parse(html).querySelector<HTMLMetaElement>('meta[name="theme-color"]')
        ?.content
    ).toBe(look.pageColor);
    expect(html).toContain('font-family:"vn-nunito"');
    expect(html).toContain('[data-theme="noir"]');
    expect(html).not.toContain('[data-theme="plain"]');
  });

  it('is not broken out of by what the story says', () => {
    const words = '</script><script>alert(1)</script><!-- <script> $& $1';
    const hostile = novel({ a: [p(words)] }).story;
    const page = parse(novelPage(hostile, setup, parts()));
    expect(page.querySelectorAll('script')).toHaveLength(3);
    expect(embedded(page, STORY_ELEMENT_ID)).toEqual(hostile);
  });

  it('keeps quotes and markup in titles as text', () => {
    const title = `"Tom" & 'Ann' <b></title><img src=x>`;
    const page = parse(
      novelPage(
        { ...story, title, subtitle: title, author: title },
        { ...setup, lang: '"><img src=y>' },
        parts()
      )
    );
    expect(page.title).toBe(title);
    expect(page.querySelector('img')).toBeNull();
    expect(
      page.querySelector<HTMLMetaElement>('meta[name="author"]')?.content
    ).toBe(title);
    expect(
      page.querySelector<HTMLMetaElement>('meta[name="description"]')?.content
    ).toBe(title);
    expect(embedded(page, STORY_ELEMENT_ID)).toMatchObject({ title });
  });

  it('escapes line separators in its data', () => {
    const separated = novel({ a: [p('one\u2028two\u2029three')] }).story;
    const html = novelPage(separated, setup, parts());
    expect(html).not.toMatch(/[\u2028\u2029]/);
    expect(embedded(parse(html), STORY_ELEMENT_ID)).toEqual(separated);
  });

  it('keeps a closing tag inside the player from ending it', () => {
    const page = parse(
      novelPage(story, setup, parts('say("</script></SCRIPT>")'))
    );
    expect(page.querySelector('script:not([type])')?.textContent).toBe(
      String.raw`say("<\/script><\/SCRIPT>")`
    );
  });

  it('loads nothing from elsewhere', () => {
    const html = novelPage(story, setup, parts());
    expect(html).not.toMatch(/https?:|@import|url\(\s*["']?\/\//i);
    expect(parse(html).querySelector('[src], link')).toBeNull();
  });
});
