import { describe, expect, it } from 'vitest';

import {
  applyEffect,
  evaluate,
  formatValue,
  isVariableName,
  parseCondition,
  parseEffects,
  type StoryScope,
  type StoryValue,
  toVariableName,
  variablesIn,
} from '../src';

function scope(values: Record<string, StoryValue> = {}, random = 0): StoryScope {
  return {
    get: (name) => values[name],
    seen: (id) => (id === 'foundry' ? 2 : 0),
    random: () => random,
  };
}

function run(source: string, values: Record<string, StoryValue> = {}, random = 0): StoryValue {
  const parsed = parseCondition(source);
  if (!parsed.ok) throw parsed.error;
  return evaluate(parsed.value!, scope(values, random));
}

function errorOf(source: string): string {
  const parsed = parseCondition(source);
  return parsed.ok ? 'ok' : parsed.error.code;
}

describe('conditions', () => {
  it.each<[string, StoryValue]>([
    ['charm >= 3 and not met', true],
    ['charm > 3 or met', false],
    ['charm = 3', true],
    ['charm == 3 && !met', true],
    ['name == "Dubs"', true],
    ["name != 'Dubs'", false],
    ['name == “Dubs”', true],
    ['1 + 2 * 3', 7],
    ['(1 + 2) * 3', 9],
    ['-charm + 5', 2],
    ['10 / 4', 2.5],
    ['1 / 0', 0],
    ['not charm == 4', true],
    ['not not met', false],
    ['seen("foundry") >= 2', true],
    ['seen("elsewhere")', 0],
    ['undeclared', false],
    ['met == 0', true],
    ['true and 1.5 < 2', true],
    ['name + 1', 'Dubs1'],
  ])('%s is %s', (source, expected) => {
    expect(run(source, { charm: 3, met: false, name: 'Dubs' })).toBe(expected);
  });

  it('rolls whole numbers within the given bounds', () => {
    expect(run('random(1, 6)', {}, 0)).toBe(1);
    expect(run('random(1, 6)', {}, 0.999)).toBe(6);
    expect(run('random(6, 1)', {}, 0.999)).toBe(6);
  });

  it('treats blank input as no condition', () => {
    expect(parseCondition('  ')).toEqual({ ok: true, value: null });
    expect(parseCondition(null)).toEqual({ ok: true, value: null });
  });

  it.each([
    ['charm >=', 'unfinished'],
    ['charm 3', 'unexpected'],
    ['(charm', 'unfinished'],
    ['name == "Dubs', 'unclosedText'],
    ['roll(1)', 'unknownFunction'],
    ['toString(1)', 'unknownFunction'],
    ['random(1)', 'wrongArguments'],
    ['charm # 3', 'unexpected'],
    ['and charm', 'unexpected'],
  ])('reports %s as %s', (source, code) => {
    expect(errorOf(source)).toBe(code);
  });

  it('lists the variables it reads once each', () => {
    const parsed = parseCondition('a and (b > a or seen("x")) and -c < 2');
    expect(parsed.ok && variablesIn(parsed.value)).toEqual(['a', 'b', 'c']);
    expect(variablesIn(null)).toEqual([]);
  });
});

describe('state changes', () => {
  function apply(source: string, values: Record<string, StoryValue>): Record<string, StoryValue> {
    const parsed = parseEffects(source);
    if (!parsed.ok) throw parsed.error;
    const result = { ...values };
    for (const effect of parsed.value) result[effect.name] = applyEffect(effect, scope(result));
    return result;
  }

  it('runs in order, separated by semicolons, commas or lines', () => {
    expect(apply('a = 2; b = a + 1, c += b\nd', { c: 10 })).toEqual({
      a: 2,
      b: 3,
      c: 13,
      d: true,
    });
  });

  it('subtracts, joins text and clears flags', () => {
    expect(apply('a -= 3; n += " Dubs"; not met;', { a: 1, n: 'Old', met: true })).toEqual({
      a: -2,
      n: 'Old Dubs',
      met: false,
    });
  });

  it.each([
    ['3 = a', 'expectedVariable'],
    ['true = 1', 'expectedVariable'],
    ['a > 3', 'expectedAssignment'],
    ['a = ', 'unfinished'],
    ['a = 1 b = 2', 'unexpected'],
    ['not a = 1', 'unexpected'],
  ])('reports %s as %s', (source, code) => {
    const parsed = parseEffects(source);
    expect(parsed.ok ? 'ok' : parsed.error.code).toBe(code);
  });

  it('treats blank input as no changes', () => {
    expect(parseEffects('')).toEqual({ ok: true, value: [] });
  });
});

describe('names and values', () => {
  it('accepts letters of any script but not keywords or functions', () => {
    expect(['trust', '_x1', 'été', '信頼'].every(isVariableName)).toBe(true);
    expect(['', '1st', 'a b', 'not', 'seen', 'a-b'].some(isVariableName)).toBe(false);
  });

  it.each([
    ['Trust in Juno', 'trust_in_juno'],
    ['  2nd chance! ', 'v_2nd_chance'],
    ['Reader’s name', 'readers_name'],
    ['Not', 'not_'],
    ['!!', ''],
  ])('turns the label %s into %s', (label, name) => {
    expect(toVariableName(label)).toBe(name);
  });

  it('writes text so that it reads back the same', () => {
    const value = String.raw`say "hi" \ bye`;
    expect(run(formatValue(value))).toBe(value);
    expect(formatValue(3)).toBe('3');
  });
});

describe('curly quotes', () => {
  const effectValue = (source: string) => {
    const parsed = parseEffects(source);
    if (!parsed.ok || parsed.value[0].value.type !== 'value') return undefined;
    return parsed.value[0].value.value;
  };

  it('can stand around a text', () => {
    expect(effectValue('name = “Ace”')).toBe('Ace');
    expect(effectValue('name = ‘Ace’')).toBe('Ace');
    expect(effectValue('name = “Ace"')).toBe('Ace');
  });

  it('are kept inside one', () => {
    expect(effectValue('name = "the “Ace”"')).toBe('the “Ace”');
    expect(effectValue('name = "D’Arcy"')).toBe('D’Arcy');
    expect(effectValue(`name = ${formatValue('the “Ace”, "D’Arcy"')}`)).toBe('the “Ace”, "D’Arcy"');
  });
});

describe('names in scripts with vowel signs', () => {
  it('keeps them whole and apart', () => {
    expect(toVariableName('माला')).toBe('माला');
    expect(toVariableName('मेला')).toBe('मेला');
    expect(isVariableName('माला')).toBe(true);
    expect(parseCondition('माला >= 3').ok).toBe(true);
  });
});
