import { describe, expect, it } from 'vitest';

import { conditionInWords, effectsInWords, type StoryWords } from '../src';

const labels: Record<string, string> = { charm: 'Charm', met_juno: 'Met Juno' };
const words: StoryWords = {
  nameOf: (name) => labels[name] ?? name,
  not: (label) => `not ${label}`,
};

describe('conditionInWords', () => {
  it.each([
    ['charm >= 3', 'Charm ≥ 3'],
    ['charm != 3 and met_juno', 'Charm ≠ 3, Met Juno'],
    ['not met_juno', 'not Met Juno'],
    ['nick == "Ace"', 'nick = “Ace”'],
    ['charm > 1 or met_juno', 'charm > 1 or met_juno'],
    [' charm >= ', 'charm >='],
  ])('%s', (source, expected) => {
    expect(conditionInWords(source, words)).toBe(expected);
  });
});

describe('effectsInWords', () => {
  it.each([
    ['charm += 1; met_juno', 'Charm +1, Met Juno'],
    ['charm -= 2', 'Charm −2'],
    ['charm += -2', 'Charm −2'],
    ['not met_juno', 'not Met Juno'],
    ['nick = "Ace"; charm = 4', 'nick = “Ace”, Charm = 4'],
    ['nick += "!"', 'nick += “!”'],
    ['charm = charm * 2', 'charm = charm * 2'],
  ])('%s', (source, expected) => {
    expect(effectsInWords(source, words)).toBe(expected);
  });
});
