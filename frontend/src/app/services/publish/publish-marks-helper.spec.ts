import { describe, expect, it } from 'vitest';

import { applyMarks, MARK_TAGS, TYPST_MARK_TAGS } from './publish-marks-helper';

describe('publish-marks-helper', () => {
  describe('TYPST_MARK_TAGS', () => {
    it('should define Typst tag pairs for standard marks', () => {
      expect(TYPST_MARK_TAGS['bold']).toEqual(['#strong[', '];']);
      expect(TYPST_MARK_TAGS['italic']).toEqual(['#emph[', '];']);
      expect(TYPST_MARK_TAGS['code']).toEqual(['`', '`']);
      expect(TYPST_MARK_TAGS['underline']).toEqual(['#underline[', '];']);
      expect(TYPST_MARK_TAGS['strike']).toEqual(['#strike[', '];']);
    });

    it('should end every call, so that a bracket behind it stays text', () => {
      const calls = Object.values(TYPST_MARK_TAGS).filter(([open]) =>
        open.startsWith('#')
      );

      expect(calls.length).toBeGreaterThan(0);
      expect(calls.map(([, close]) => close)).toEqual(calls.map(() => '];'));
    });
  });

  describe('applyMarks', () => {
    it('should return text unchanged when marks array is empty', () => {
      expect(applyMarks('hello', [], MARK_TAGS)).toBe('hello');
    });

    it('should wrap text with a single HTML mark', () => {
      expect(applyMarks('hello', ['bold'], MARK_TAGS)).toBe(
        '<strong class="ink-mark-bold">hello</strong>'
      );
    });

    it('should wrap text with multiple HTML marks in order', () => {
      const result = applyMarks('hello', ['bold', 'italic'], MARK_TAGS);
      expect(result).toBe(
        '<em class="ink-mark-italic"><strong class="ink-mark-bold">hello</strong></em>'
      );
    });

    it('should skip unknown mark types', () => {
      expect(applyMarks('hello', ['unknown'], MARK_TAGS)).toBe('hello');
    });

    it('should apply Typst marks correctly', () => {
      const result = applyMarks(
        'hello',
        ['bold', 'underline'],
        TYPST_MARK_TAGS
      );
      expect(result).toBe('#underline[#strong[hello];];');
    });
  });
});
