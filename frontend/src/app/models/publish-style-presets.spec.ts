import { describe, expect, it } from 'vitest';

import {
  createDefaultPublishStyles,
  DEFAULT_COLUMN_GAP,
} from './publish-style';
import {
  getPublishStylePreset,
  PUBLISH_STYLE_PRESETS,
  reflowablePresets,
} from './publish-style-presets';

describe('publish-style-presets', () => {
  it('exposes 8 presets with unique ids and stable required fields', () => {
    const ids = PUBLISH_STYLE_PRESETS.map(p => p.id);
    expect(ids).toEqual([
      'manuscript',
      'paperback',
      'ebook',
      'ebookModern',
      'ebookLarge',
      'webSerial',
      'largePrint',
      'reference',
    ]);
    expect(new Set(ids).size).toBe(ids.length);

    for (const preset of PUBLISH_STYLE_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(typeof preset.build).toBe('function');
    }
  });

  it('every preset.build() stamps its own id on styles.preset', () => {
    for (const preset of PUBLISH_STYLE_PRESETS) {
      const styles = preset.build();
      expect(styles.preset).toBe(preset.id);
    }
  });

  it('build() returns a fresh object each call (no shared mutable state)', () => {
    for (const preset of PUBLISH_STYLE_PRESETS) {
      const a = preset.build();
      const b = preset.build();
      expect(a).not.toBe(b);
      expect(a.baseText).not.toBe(b.baseText);
      a.baseText.fontSize = 999;
      expect(b.baseText.fontSize).not.toBe(999);
    }
  });

  it.each(PUBLISH_STYLE_PRESETS.map(({ id, build }) => [id, build()] as const))(
    'the preset %s shows where a paragraph begins, by an indent or some space',
    (_id, { baseText, nodes }) => {
      const indent = baseText.firstLineIndent ?? 0;
      const space = nodes.paragraph?.box?.marginBottom ?? 0;

      expect(indent > 0).toBe(space === 0);
      // One of its own would count more than the field for the body text.
      expect(nodes.paragraph?.text).toBeUndefined();
    }
  );

  it('every preset and the defaults build single-column pages', () => {
    expect(createDefaultPublishStyles().page.columns).toBe(1);
    expect(createDefaultPublishStyles().page.columnGap).toBe(
      DEFAULT_COLUMN_GAP
    );
    for (const preset of PUBLISH_STYLE_PRESETS) {
      const page = preset.build().page;
      expect(page.columns).toBe(1);
      expect(page.columnGap).toBe(DEFAULT_COLUMN_GAP);
    }
  });

  describe('manuscript', () => {
    const styles = getPublishStylePreset('manuscript')!.build();

    it('uses Courier-style submission format', () => {
      expect(styles.baseText.font).toBe('serifManuscript');
      expect(styles.baseText.fontSize).toBe(12);
      expect(styles.baseText.lineHeight).toBe(2);
      // Half an inch: three times the 12 points of its letters.
      expect(styles.baseText.firstLineIndent).toBe(3);
    });

    it('uses 1" margins on US Letter with running header', () => {
      expect(styles.page.size).toBe('us-letter');
      expect(styles.page.marginTop).toBe(1);
      expect(styles.page.marginBottom).toBe(1);
      expect(styles.page.marginInside).toBe(1);
      expect(styles.page.marginOutside).toBe(1);
      expect(styles.page.runningHeader).toBe(true);
      expect(styles.page.pageNumbers).toBe('numeric');
    });

    it('chapter titles uppercase, page break, generous top margin', () => {
      expect(styles.structure.chapterTitle.text.transform).toBe('uppercase');
      expect(styles.structure.chapterTitle.pageBreakBefore).toBe(true);
      expect(styles.structure.chapterTitle.box.marginTop).toBe(144);
    });
  });

  describe('ebook', () => {
    const styles = getPublishStylePreset('ebook')!.build();

    it('disables page chrome the way reflowable readers expect', () => {
      expect(styles.page.size).toBe('us-trade');
      expect(styles.page.runningHeader).toBe(false);
      expect(styles.page.pageNumbers).toBe('none');
    });
  });

  describe('getPublishStylePreset', () => {
    it('returns the preset for known ids', () => {
      expect(getPublishStylePreset('paperback')?.id).toBe('paperback');
      expect(getPublishStylePreset('manuscript')?.label).toBe('Manuscript');
    });

    it('returns undefined for unknown / empty / case-mismatched ids', () => {
      expect(getPublishStylePreset('nope')).toBeUndefined();
      expect(getPublishStylePreset('')).toBeUndefined();
      expect(getPublishStylePreset('PAPERBACK')).toBeUndefined();
    });
  });

  describe('reflowablePresets', () => {
    it('drops print presets for reflowable output', () => {
      const ids = reflowablePresets().map(p => p.id);
      expect(ids).toEqual([
        'ebook',
        'ebookModern',
        'ebookLarge',
        'webSerial',
        'reference',
      ]);
    });

    it('does not name print terms in reflowable preset labels', () => {
      for (const p of reflowablePresets().filter(
        p => p.medium === 'reflowable'
      )) {
        expect(p.label).not.toMatch(/paperback|6x9|letter|a4/i);
      }
    });
  });
});
