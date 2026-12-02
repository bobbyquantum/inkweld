import { describe, expect, it } from 'vitest';

import {
  DEFAULT_EDITOR_APPEARANCE,
  EDITOR_FONT_SIZE_MAX,
  EDITOR_FONT_SIZE_MIN,
  EDITOR_FONT_STACKS,
  EDITOR_FONTS,
  EDITOR_LINE_HEIGHT_MAX,
  EDITOR_LINE_HEIGHT_MIN,
  editorAppearanceStyles,
  isDefaultEditorAppearance,
  normalizeEditorAppearance,
} from './editor-appearance';

describe('editor appearance', () => {
  describe('normalizeEditorAppearance', () => {
    it('returns the defaults for nothing stored', () => {
      expect(normalizeEditorAppearance(undefined)).toEqual(
        DEFAULT_EDITOR_APPEARANCE
      );
      expect(normalizeEditorAppearance(null)).toEqual(
        DEFAULT_EDITOR_APPEARANCE
      );
      expect(normalizeEditorAppearance('serif')).toEqual(
        DEFAULT_EDITOR_APPEARANCE
      );
    });

    it('fills fields missing from an older save with their defaults', () => {
      expect(normalizeEditorAppearance({ font: 'serif' })).toEqual({
        ...DEFAULT_EDITOR_APPEARANCE,
        font: 'serif',
      });
    });

    it('keeps every valid field', () => {
      const stored = {
        font: 'typewriter',
        fontSize: 20,
        lineHeight: 1.8,
        columnWidth: 'narrow',
        paragraphSpacing: 'relaxed',
        firstLineIndent: true,
      };
      expect(normalizeEditorAppearance(stored)).toEqual(stored);
    });

    it('replaces unknown choices and wrong types with defaults', () => {
      expect(
        normalizeEditorAppearance({
          font: 'comic-sans',
          fontSize: '18',
          lineHeight: Number.NaN,
          columnWidth: 'huge',
          paragraphSpacing: 3,
          firstLineIndent: 'yes',
        })
      ).toEqual(DEFAULT_EDITOR_APPEARANCE);
    });

    it('clamps sizes into range and rounds them to the slider steps', () => {
      expect(
        normalizeEditorAppearance({ fontSize: 4, lineHeight: 9 })
      ).toMatchObject({
        fontSize: EDITOR_FONT_SIZE_MIN,
        lineHeight: EDITOR_LINE_HEIGHT_MAX,
      });
      expect(
        normalizeEditorAppearance({ fontSize: 99, lineHeight: 0.5 })
      ).toMatchObject({
        fontSize: EDITOR_FONT_SIZE_MAX,
        lineHeight: EDITOR_LINE_HEIGHT_MIN,
      });
      expect(
        normalizeEditorAppearance({ fontSize: 17.6, lineHeight: 1.6500001 })
      ).toMatchObject({ fontSize: 18, lineHeight: 1.7 });
    });
  });

  describe('isDefaultEditorAppearance', () => {
    it('is true only for the defaults', () => {
      expect(isDefaultEditorAppearance({ ...DEFAULT_EDITOR_APPEARANCE })).toBe(
        true
      );
      expect(
        isDefaultEditorAppearance({
          ...DEFAULT_EDITOR_APPEARANCE,
          firstLineIndent: true,
        })
      ).toBe(false);
      expect(
        isDefaultEditorAppearance({
          ...DEFAULT_EDITOR_APPEARANCE,
          fontSize: 17,
        })
      ).toBe(false);
    });
  });

  describe('editorAppearanceStyles', () => {
    it('reproduces the editor as it was for the defaults', () => {
      expect(editorAppearanceStyles(DEFAULT_EDITOR_APPEARANCE)).toEqual({
        '--editor-font-family': "Roboto, 'Helvetica Neue', sans-serif",
        '--editor-font-size': '16px',
        '--editor-line-height': '1.5',
        '--editor-column-width': '100%',
        '--editor-paragraph-spacing': '0.625em',
        '--editor-first-line-indent': '0',
      });
    });

    it('maps each choice to its CSS value', () => {
      expect(
        editorAppearanceStyles({
          font: 'typewriter',
          fontSize: 20,
          lineHeight: 1.8,
          columnWidth: 'narrow',
          paragraphSpacing: 'none',
          firstLineIndent: true,
        })
      ).toEqual({
        '--editor-font-family':
          "'Courier Prime', 'Courier New', Courier, monospace",
        '--editor-font-size': '20px',
        '--editor-line-height': '1.8',
        '--editor-column-width': '60ch',
        '--editor-paragraph-spacing': '0',
        '--editor-first-line-indent': '2em',
      });
    });

    it('has a font stack ending in a generic family for every font', () => {
      for (const font of EDITOR_FONTS) {
        expect(EDITOR_FONT_STACKS[font]).toMatch(
          /(serif|sans-serif|monospace)$/
        );
      }
    });
  });
});
