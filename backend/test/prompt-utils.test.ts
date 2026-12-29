import { describe, it, expect } from 'bun:test';
import { estimateTokens, getModelLimits, optimizePromptForModel } from '../src/utils/prompt-utils';

describe('prompt-utils', () => {
  describe('estimateTokens', () => {
    it('should return 0 for empty string', () => {
      expect(estimateTokens('')).toBe(0);
    });

    it('should return 0 for null/undefined', () => {
      expect(estimateTokens(null as unknown as string)).toBe(0);
      expect(estimateTokens(undefined as unknown as string)).toBe(0);
    });

    it('should estimate tokens based on character count', () => {
      // ~4 characters per token
      expect(estimateTokens('hello')).toBe(2); // 5 chars -> ceil(5/4) = 2
      expect(estimateTokens('hello world')).toBe(3); // 11 chars -> ceil(11/4) = 3
      expect(estimateTokens('a')).toBe(1); // 1 char -> ceil(1/4) = 1
    });

    it('should handle longer text', () => {
      const longText = 'This is a longer piece of text that should have more tokens.';
      expect(estimateTokens(longText)).toBe(Math.ceil(longText.length / 4));
    });
  });

  describe('getModelLimits', () => {
    it('should return undefined for unknown models', () => {
      expect(getModelLimits('unknown-provider', 'unknown-model')).toBeUndefined();
    });

    it('should return limits for known models', () => {
      const limits = getModelLimits('openrouter', 'black-forest-labs/flux.2-klein-4b');
      expect(limits).toMatchObject({ maxPromptChars: 3000, supportsImageInput: true });
    });
  });

  describe('optimizePromptForModel', () => {
    it('should return original prompt if no limits', () => {
      const result = optimizePromptForModel('test prompt', 'unknown', 'unknown-model');

      expect(result.prompt).toBe('test prompt');
      expect(result.wasOptimized).toBe(false);
      expect(result.originalChars).toBe(11);
      expect(result.optimizedChars).toBe(11);
    });

    it('should return original prompt if within limits', () => {
      const result = optimizePromptForModel('short prompt', 'unknown', 'model', 100);

      expect(result.prompt).toBe('short prompt');
      expect(result.wasOptimized).toBe(false);
    });

    it('should truncate prompt if exceeds user-specified limit', () => {
      const longPrompt =
        'This is a very long prompt that should be truncated. It has multiple sentences.';
      const result = optimizePromptForModel(longPrompt, 'unknown', 'model', 30);

      expect(result.wasOptimized).toBe(true);
      expect(result.optimizedChars).toBeLessThanOrEqual(30);
      expect(result.originalChars).toBe(longPrompt.length);
    });

    it('should prefer truncating at sentence boundaries', () => {
      const prompt = 'First sentence. Second sentence. Third sentence that is very long.';
      const result = optimizePromptForModel(prompt, 'unknown', 'model', 40);

      expect(result.wasOptimized).toBe(true);
      // Should end at a sentence boundary
      expect(
        result.prompt.endsWith('.') || result.prompt.endsWith('!') || result.prompt.endsWith('?')
      ).toBe(true);
    });

    it('should fall back to word boundaries if no good sentence boundary', () => {
      const prompt = 'word1 word2 word3 word4 word5 word6 word7 word8';
      const result = optimizePromptForModel(prompt, 'unknown', 'model', 25);

      expect(result.wasOptimized).toBe(true);
      // Should not end in middle of a word
      expect(result.prompt.endsWith(' ')).toBe(false);
    });
  });
});
