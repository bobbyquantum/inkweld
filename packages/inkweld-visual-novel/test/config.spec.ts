import { describe, expect, it } from 'vitest';

import {
  coerceValue,
  createNovelConfig,
  DEFAULT_ACCENT,
  normalizeNovelConfig,
  novelConfigMetadata,
  readNovelConfig,
  speakerKeyOf,
} from '../src';

describe('novel config', () => {
  it('survives a round trip through element metadata', () => {
    const config = {
      ...createNovelConfig(),
      title: 'Dustmote',
      chapters: ['a', 'b'],
      protagonist: 'name:dubs',
    };
    expect(readNovelConfig(novelConfigMetadata(config))).toEqual(config);
  });

  it('gives defaults for missing or damaged metadata', () => {
    expect(readNovelConfig(undefined)).toEqual(createNovelConfig());
    expect(readNovelConfig({ visualNovelConfig: '{oops' })).toEqual(createNovelConfig());
    expect(normalizeNovelConfig([1])).toEqual(createNovelConfig());
  });

  it('drops what is not valid and keeps the rest', () => {
    const config = normalizeNovelConfig({
      chapters: ['a', 7, 'a', ''],
      variables: [
        { name: 'trust', type: 'number', initial: '3', shown: true, ask: true },
        { name: 'trust', type: 'flag' },
        { name: 'bad name', type: 'flag' },
        { name: 'who', type: 'text', initial: 5, ask: true },
        'nonsense',
      ],
      cast: [
        {
          key: 'name:juno',
          color: 'red',
          side: 'up',
          expressions: [{ name: 'wry' }],
        },
        {},
      ],
      look: { layout: 'cube', accent: '#12345z' },
    });
    expect(config.chapters).toEqual(['a']);
    expect(config.variables).toEqual([
      {
        name: 'trust',
        type: 'number',
        initial: 3,
        label: '',
        shown: true,
        ask: false,
      },
      {
        name: 'who',
        type: 'text',
        initial: '5',
        label: '',
        shown: false,
        ask: true,
      },
    ]);
    expect(config.cast).toEqual([
      {
        key: 'name:juno',
        color: '',
        side: 'auto',
        portrait: '',
        expressions: [{ name: 'wry', image: '' }],
      },
    ]);
    expect(config.look).toMatchObject({
      layout: 'stage',
      accent: DEFAULT_ACCENT,
    });
  });

  it('coerces values to the variable type', () => {
    expect(coerceValue('true', 'flag')).toBe(true);
    expect(coerceValue(2, 'flag')).toBe(true);
    expect(coerceValue('false', 'flag')).toBe(false);
    expect(coerceValue('x', 'number')).toBe(0);
    expect(coerceValue(true, 'text')).toBe('true');
    expect(coerceValue({}, 'text')).toBe('');
  });

  it('identifies speakers by element, else by name', () => {
    expect(speakerKeyOf('el-1', 'Juno')).toBe('id:el-1');
    expect(speakerKeyOf(null, ' Juno ')).toBe('name:juno');
  });
});
