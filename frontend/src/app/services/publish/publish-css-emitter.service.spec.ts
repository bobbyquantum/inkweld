import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  createDefaultPublishStyles,
  type PublishStyles,
} from '@models/publish-style';
import { PUBLISH_STYLE_PRESETS } from '@models/publish-style-presets';
import { beforeEach, describe, expect, it } from 'vitest';

import { styleRules, styleSelectors } from '../../../testing/style-rules';
import { PublishCssEmitterService } from './publish-css-emitter.service';

describe('PublishCssEmitterService', () => {
  let service: PublishCssEmitterService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), PublishCssEmitterService],
    });
    service = TestBed.inject(PublishCssEmitterService);
  });

  function html(modify?: (styles: PublishStyles) => void): string {
    const styles = createDefaultPublishStyles();
    modify?.(styles);
    return service.emitHtmlStylesheet(styles);
  }

  describe('page columns', () => {
    it('emits no column rules for a single-column page', () => {
      const css = html();
      expect(css).not.toContain('column-count');
      expect(css).not.toContain('.ink-columns');
    });

    it('treats a plan saved without columns as one column', () => {
      const css = html(s => {
        delete s.page.columns;
        delete s.page.columnGap;
      });
      expect(css).not.toContain('column-count');
    });

    it('emits column-count, the gap and a narrow-screen fallback for two columns', () => {
      const css = html(s => {
        s.page.columns = 2;
        s.page.columnGap = 0.4;
      });
      expect(css).toContain(
        '.ink-columns { column-count: 2; column-gap: 0.4in; }'
      );
      expect(css).toMatch(
        /@media \(max-width: 700px\) \{ \.ink-columns \{ column-count: 1;/
      );
    });

    it('uses the default gap when none is set', () => {
      const css = html(s => {
        s.page.columns = 2;
        delete s.page.columnGap;
      });
      expect(css).toContain('column-gap: 0.25in');
    });

    it('has the title page, the contents and the titles of chapters span both', () => {
      const of = styleRules(html(s => (s.page.columns = 2)));
      for (const across of [
        'title-page',
        'copyright',
        'ink-frontmatter-dedication',
        'ink-toc',
        'ink-chapter-title',
        'ink-wb-section-title',
      ]) {
        expect(of(`.ink-columns .${across}`)).toBe('column-span: all;');
      }
    });

    it('keeps what would lose its meaning in two parts whole', () => {
      const of = styleRules(html(s => (s.page.columns = 2)));
      for (const whole of [
        'ink-wb-entry',
        'ink-doc-pictures',
        'ink-doc-table-box',
        'ink-doc-code-block',
      ]) {
        expect(of(`.ink-columns .${whole}`)).toBe('break-inside: avoid;');
      }
      expect(of('.ink-columns .ink-wb-field')).toBe(
        'grid-column: span 12 !important;'
      );
    });

    it('never emits column rules into the EPUB stylesheet', () => {
      const styles = createDefaultPublishStyles();
      styles.page.columns = 2;
      const css = service.emitEpubStylesheet(styles, 'ltr');
      expect(css).not.toContain('column-count');
      expect(css).not.toContain('.ink-columns');
    });
  });

  it('declares a light page so a dark-mode reader keeps the text readable', () => {
    const css = html();
    expect(css).toContain(':root { color-scheme: light; }');
    expect(styleRules(css)('html')).toContain('background: #ffffff;');
    expect(
      service.emitEpubStylesheet(createDefaultPublishStyles(), 'ltr')
    ).not.toContain('color-scheme');
  });

  it('gives the page the style of the text, and not that of a title', () => {
    const css = html(s => {
      s.baseText = { font: 'sansClean', fontSize: 13, color: '#003366' };
      s.structure.chapterTitle.text = { font: 'serifManuscript' };
    });
    const body = styleRules(css)('body');
    expect(body).toContain('font-family: "Source Sans 3"');
    expect(body).toContain('font-size: 13pt;');
    expect(body).toContain('color: #003366;');
    expect(body).not.toContain('Courier');
  });

  it('has no empty lines where a style says nothing', () => {
    const styles = createDefaultPublishStyles();
    styles.baseText.firstLineIndent = 0;
    for (const css of [
      service.emitHtmlStylesheet(styles),
      service.emitEpubStylesheet(styles, 'ltr'),
    ]) {
      expect(css).not.toMatch(/^\s*$/m);
    }
  });

  it('moves the lists of an e-book in from the side where its lines begin', () => {
    const list = (direction: 'ltr' | 'rtl') =>
      styleRules(
        service.emitEpubStylesheet(createDefaultPublishStyles(), direction)
      )('.ink-wb-long ul');
    expect(list('ltr')).toContain('padding-left: ');
    expect(list('rtl')).toContain('padding-right: ');
  });

  // The menu and the search of a website have paragraphs, lists and links too.
  it('changes nothing on a page that has no class of the book', () => {
    const bare = styleSelectors(html()).filter(
      selector => !selector.startsWith('.')
    );
    expect(new Set(bare)).toEqual(
      new Set([
        '*',
        '*::before',
        '*::after',
        ':root',
        'html',
        'body',
        'p',
        'img',
      ])
    );
  });

  describe.each(PUBLISH_STYLE_PRESETS.map(preset => [preset.id, preset]))(
    'an e-book in the style %s',
    (_, preset) => {
      const css = (direction: 'ltr' | 'rtl' = 'ltr') =>
        service.emitEpubStylesheet(preset.build(), direction);

      it('has nothing that older e-readers stumble over', () => {
        expect(css()).not.toMatch(
          /\b(?:grid|flex|inline-start|inline-end|clip|clamp)\b|var\(|calc\(|@/
        );
      });

      // EPUBCheck refuses both.
      it('leaves the direction to the markup', () => {
        expect(css('rtl')).not.toMatch(/[ ;{](?:direction|unicode-bidi):/);
      });

      it('has all its lengths grow with the text, but for thin lines', () => {
        const fixed = css().match(
          /[a-z-]+: [^;]*\d(?:pt|px|in|cm|mm)\b[^;]*;/g
        );
        for (const declaration of fixed ?? []) {
          expect(declaration).toMatch(/^border/);
        }
      });

      it('writes no number that has lost its meaning', () => {
        expect(css()).not.toMatch(/NaN|undefined|null|Infinity|\[object/);
        expect(service.emitHtmlStylesheet(preset.build())).not.toMatch(
          /NaN|undefined|null|Infinity|\[object/
        );
      });
    }
  );

  describe('untrusted plan values', () => {
    const breakout = 'red}</style><script>alert(1)</script><style>';

    it('drops style values that are not of their type', () => {
      const css = html(styles => {
        const loose = styles.baseText as unknown as Record<string, unknown>;
        loose['color'] = breakout;
        loose['style'] = breakout;
        loose['align'] = breakout;
        loose['fontSize'] = breakout;
      });
      expect(css).not.toContain('</style>');
      expect(css).not.toContain('alert(1)');
    });

    it.each(['rgb(10, 20, 30)', 'hsl(-30, 100%, 50%)', 'navy', '#123456'])(
      'keeps the colour %s',
      color => {
        const css = html(styles => (styles.baseText.color = color));
        expect(styleRules(css)('body')).toContain(`color: ${color};`);
      }
    );
  });
});
