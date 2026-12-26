import { describe, expect, it } from 'vitest';

import { picturesIn, variableUses } from '../src';
import { choice, novel, p, say, step } from './helpers';

describe('picturesIn', () => {
  it('lists each picture of the story once', () => {
    const { story } = novel(
      {
        a: [
          step('background', { src: 'media://hall' }),
          say('Juno', 'Hello.'),
          {
            type: 'paragraph',
            content: [{ type: 'image', attrs: { src: 'media://map' } }],
          },
        ],
        b: [step('background', { src: 'media://hall' }), step('background', {}), p('Dark.')],
      },
      {
        cover: 'media://cover',
        cast: [
          {
            key: 'name:juno',
            color: '',
            side: 'auto',
            portrait: 'media://juno',
            expressions: [{ name: 'wry', image: 'media://juno-wry' }],
          },
        ],
      },
    );
    expect(picturesIn(story)).toEqual([
      'media://cover',
      'media://juno',
      'media://juno-wry',
      'media://hall',
      'media://map',
    ]);
  });
});

describe('variableUses', () => {
  it('counts conditions, changes and places in the text', () => {
    const { story } = novel({
      a: [
        p('Hello {name}.'),
        choice('Ask {name}', {
          when: 'trust > 1 and met',
          effects: 'trust += luck',
        }),
        step('if', { when: 'met' }),
        step('set', { effects: 'met = false' }),
        step('endif'),
        step('jump', { target: '@end', when: 'trust > 3' }),
      ],
    });
    expect(Object.fromEntries(variableUses(story))).toEqual({
      name: 2,
      trust: 3,
      met: 3,
      luck: 1,
    });
  });

  it('passes over what cannot be read', () => {
    const { story } = novel({ a: [p('Hi'), step('set', { effects: '((' })] });
    expect(variableUses(story).size).toBe(0);
  });
});
