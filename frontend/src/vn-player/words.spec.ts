import { type NovelVariable } from '@inkweld/visual-novel';
import { describe, expect, it } from 'vitest';

import { novel, STRINGS, variable } from './testing';
import { StoryWording } from './words';

function wording(...variables: NovelVariable[]): StoryWording {
  return new StoryWording(novel({}, { variables }).story, STRINGS);
}

const words = wording(
  variable('charm', 0, { shown: true, label: 'Charm' }),
  variable('wit', 0, { shown: true }),
  variable('juno', false, { shown: true, label: 'Met Juno' }),
  variable('nick', '', { shown: true, label: 'Nickname' }),
  variable('secret', 0)
);

describe('what a choice needs', () => {
  it('reads like a game when it is a number to reach', () => {
    expect(words.requirement('charm >= 3')).toBe('Charm 3');
    expect(words.requirement('charm >= 3 and wit >= 1')).toBe('Charm 3, wit 1');
  });

  it('is put in words otherwise', () => {
    expect(words.requirement('charm < 3')).toBe('Charm < 3');
    expect(words.requirement('juno')).toBe('Met Juno');
    expect(words.requirement('not juno and charm >= 2')).toBe(
      'not Met Juno, Charm ≥ 2'
    );
  });

  it('stays quiet about what the reader is not shown', () => {
    expect(words.requirement('secret >= 3')).toBeNull();
    expect(words.requirement('charm >= 3 and secret >= 1')).toBeNull();
    expect(words.requirement('unknown')).toBeNull();
    expect(words.requirement('seen("cellar")')).toBeNull();
  });

  it('is nothing without a condition that can be put simply', () => {
    expect(words.requirement(undefined)).toBeNull();
    expect(words.requirement('')).toBeNull();
    expect(words.requirement('charm >=')).toBeNull();
    expect(words.requirement('charm + wit > 3')).toBeNull();
  });
});

describe('what has changed', () => {
  it('gives numbers as a difference', () => {
    expect(words.change({ name: 'charm', from: 1, to: 3 })).toBe('Charm +2');
    expect(words.change({ name: 'charm', from: 1, to: -1 })).toBe('Charm −2');
    expect(words.change({ name: 'wit', from: 0.1, to: 0.3 })).toBe('wit +0.2');
  });

  it('names flags and gives texts as they are now', () => {
    expect(words.change({ name: 'juno', from: false, to: true })).toBe(
      'Met Juno'
    );
    expect(words.change({ name: 'juno', from: true, to: false })).toBe(
      'not Met Juno'
    );
    expect(words.change({ name: 'nick', from: '', to: 'Ace' })).toBe(
      'Nickname: Ace'
    );
  });
});

describe('the state', () => {
  it('lists the shown variables only', () => {
    expect(
      words.rows({ charm: 2, wit: 0, juno: true, nick: '', secret: 9 })
    ).toEqual([
      ['Charm', '2'],
      ['wit', '0'],
      ['Met Juno', 'Yes'],
      ['Nickname', '–'],
    ]);
    expect(words.rows({ juno: false })[2]).toEqual(['Met Juno', 'No']);
  });
});
