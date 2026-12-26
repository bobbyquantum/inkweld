import { describe, expect, it } from 'vitest';

import { type StoryMoment, StoryEngine } from '../src';
import { choice, jump, novel, p, passage, playThrough, say, show, step, variable } from './helpers';

describe('flow', () => {
  it('plays chapters in order and ends', () => {
    expect(playThrough(novel({ a: [p('One')], b: [say('Juno', 'Two')] }))).toEqual([
      '# Chapter a',
      'One',
      '# Chapter b',
      'juno: Two',
      'THE END',
    ]);
    expect(playThrough(novel({}))).toEqual(['THE END']);
  });

  it('comes back below the menu after a passage', () => {
    const compiled = novel({
      a: [
        choice('Foundry?', { target: 'foundry' }),
        choice('Bye'),
        p('After'),
        passage('foundry'),
        p('Straight on'),
        passage('unused'),
        p('Never'),
      ],
    });
    expect(playThrough(compiled, ['Foundry?'])).toEqual([
      '# Chapter a',
      'Foundry? | Bye',
      'Straight on',
      'After',
      'THE END',
    ]);
    expect(playThrough(compiled, ['Bye'])).toEqual([
      '# Chapter a',
      'Foundry? | Bye',
      'After',
      'THE END',
    ]);
  });

  it('can return to the choices, which drop the ones offered once', () => {
    const compiled = novel({
      a: [
        choice('Ask', { target: 'ask', once: 'true' }),
        choice('Leave'),
        passage('ask'),
        p('Answer'),
        jump('@choices'),
      ],
    });
    expect(playThrough(compiled, ['Ask', 'Leave'])).toEqual([
      '# Chapter a',
      'Ask | Leave',
      'Answer',
      'Leave',
      'THE END',
    ]);
  });

  it('nests menus inside passages', () => {
    const compiled = novel({
      a: [
        choice('In', { target: 'p' }),
        p('Outer'),
        passage('p'),
        choice('Deeper', { target: 'q' }),
        p('Inner'),
        passage('q'),
        p('Bottom'),
      ],
    });
    expect(playThrough(compiled, ['In', 'Deeper'])).toEqual([
      '# Chapter a',
      'In',
      'Deeper',
      'Bottom',
      'Inner',
      'Outer',
      'THE END',
    ]);
  });

  it('jumps to other chapters, passages in them and endings', () => {
    const compiled = novel({
      a: [choice('Skip', { target: 'chapter:c' }), choice('Deep', { target: 'chapter:b#mid' })],
      b: [p('Not this'), passage('mid'), p('Mid'), jump('@next')],
      c: [p('Last'), jump('@end', { label: 'Exiled' }), p('No')],
    });
    expect(playThrough(compiled, ['Skip']).slice(2)).toEqual([
      '# Chapter c',
      'Last',
      'THE END: Exiled',
    ]);
    expect(playThrough(compiled, ['Deep']).slice(2, 4)).toEqual(['Mid', '# Chapter c']);
  });

  it('comes back from a passage in another chapter', () => {
    const compiled = novel({
      a: [
        choice('Ask', { target: 'chapter:c#ask', once: 'true' }),
        choice('Browse', { target: 'chapter:c#shop' }),
        p('Below'),
      ],
      b: [p('Two')],
      c: [p('Three'), passage('ask'), p('Long'), jump('@choices'), passage('shop'), p('Shop')],
    });
    expect(playThrough(compiled, ['Ask', 'Browse'])).toEqual([
      '# Chapter a',
      'Ask | Browse',
      'Long',
      'Browse',
      'Shop',
      'Below',
      '# Chapter b',
      'Two',
      '# Chapter c',
      'Three',
      'THE END',
    ]);
  });

  it('goes on from a passage of another chapter that no choice led to', () => {
    const compiled = novel({
      a: [jump('chapter:b#mid')],
      b: [p('Not this'), passage('mid'), p('Mid')],
      c: [p('Last')],
    });
    expect(playThrough(compiled).slice(1)).toEqual(['Mid', '# Chapter c', 'Last', 'THE END']);
  });

  it('keeps an empty first passage apart from the next one', () => {
    const compiled = novel({ a: [passage('attic'), passage('secret'), p('Secret')] });
    expect(playThrough(compiled)).toEqual(['# Chapter a', 'THE END']);
  });

  it('carries on past broken links and stops endless loops', () => {
    expect(playThrough(novel({ a: [jump('nowhere'), p('Still here')] }))).toContain('Still here');
    expect(playThrough(novel({ a: [passage('p'), jump('p')] }))).toEqual(['# Chapter a', 'STUCK']);
  });

  it('starts in the first passage of a chapter that has no opening', () => {
    expect(playThrough(novel({ a: [passage('p'), p('Hi')] }))).toEqual([
      '# Chapter a',
      'Hi',
      'THE END',
    ]);
  });
});

describe('state', () => {
  const trust = variable('trust', 0, { shown: true });

  it('follows if, else if and else', () => {
    const blocks = [
      step('if', { when: 'trust >= 5' }),
      p('high'),
      step('elseif', { when: 'trust >= 2' }),
      p('some'),
      step('if', { when: 'trust == 3' }),
      p('three'),
      step('endif'),
      step('else'),
      p('none'),
      step('endif'),
      p('done'),
    ];
    const at = (initial: number) =>
      playThrough(novel({ a: blocks }, { variables: [variable('trust', initial)] })).slice(1, -1);
    expect(at(6)).toEqual(['high', 'done']);
    expect(at(3)).toEqual(['some', 'three', 'done']);
    expect(at(2)).toEqual(['some', 'done']);
    expect(at(0)).toEqual(['none', 'done']);
  });

  it('greys out or hides what the reader cannot pick', () => {
    const compiled = novel(
      {
        a: [
          choice('Charm', { when: 'trust >= 3' }),
          choice('Secret', { when: 'trust >= 3', locked: 'hide' }),
          choice('Shrug', { effects: 'trust += 3' }),
          choice('Charm again', { when: 'trust >= 3' }),
          p('x'),
          choice('Secret', { when: 'trust >= 3', locked: 'hide' }),
        ],
      },
      { variables: [trust] },
    );
    expect(playThrough(compiled, ['Shrug'])).toEqual([
      '# Chapter a',
      '✗ Charm | Shrug | ✗ Charm again',
      'x',
      'Secret',
    ]);
  });

  it('passes by a menu with nothing to pick', () => {
    const compiled = novel(
      { a: [choice('No', { when: 'trust > 1' }), p('On')] },
      { variables: [trust] },
    );
    expect(playThrough(compiled)).toEqual(['# Chapter a', 'On', 'THE END']);
  });

  it('tells the reader about changes to shown variables only', () => {
    const { story } = novel(
      {
        a: [step('set', { effects: 'trust += 2; hidden = true; trust += 0' }), p('x'), p('y')],
      },
      { variables: [trust, variable('hidden', false)] },
    );
    const engine = new StoryEngine(story);
    engine.start();
    expect(engine.advance().changes).toEqual([{ name: 'trust', from: 0, to: 2 }]);
    expect(engine.advance().changes).toBeUndefined();
    expect(engine.state.variables).toEqual({ trust: 2, hidden: true });
  });

  it('keeps a variable to its type and takes answers', () => {
    const { story } = novel(
      { a: [step('set', { effects: 'met = 1; name += 2' }), p('x')] },
      {
        variables: [variable('met', false), variable('name', '', { ask: true })],
      },
    );
    const engine = new StoryEngine(story);
    engine.start({ name: 'Dubs', other: 'x' });
    engine.advance();
    expect(engine.state.variables).toEqual({ met: true, name: 'Dubs2' });
  });

  it('counts visits for seen()', () => {
    const compiled = novel({
      a: [
        choice('Ask', { target: 'p' }),
        passage('p'),
        p('Again'),
        jump('@choices', { when: 'seen("p") < 3' }),
      ],
    });
    expect(playThrough(compiled, ['Ask', 'Ask', 'Ask']).filter((s) => s === 'Again')).toHaveLength(
      3,
    );
  });

  it('counts a passage in its own chapter, else in the one that has it', () => {
    const visited = (id: string) => step('if', { when: `seen("${id}")` });
    const compiled = novel({
      a: [choice('Leave', { target: 'leave' }), passage('leave'), p('Cold air')],
      b: [visited('leave'), p('Wrong'), step('endif'), passage('leave'), p('Never')],
      c: [visited('b#leave'), p('Wrong'), step('else'), p('Stayed'), step('endif')],
      d: [visited('leave'), p('Once'), step('endif'), visited('a'), p('Here'), step('endif')],
    });
    const shown = playThrough(compiled, ['Leave']);
    expect(shown).not.toContain('Wrong');
    expect(shown).toEqual(expect.arrayContaining(['Cold air', 'Stayed', 'Once', 'Here']));
  });

  it('counts with decimals as people do', () => {
    const effects = 'coins -= 2.2; coins -= 1.1';
    const when = 'coins = 6.7';
    const compiled = novel(
      { a: [step('set', { effects }), step('if', { when }), p('Even'), step('endif')] },
      { variables: [variable('coins', 10)] },
    );
    expect(playThrough(compiled)).toContain('Even');
  });

  it('goes back exactly by restoring a state', () => {
    const { story } = novel(
      { a: [choice('Up', { effects: 'trust += 1' }), p('x'), p('y')] },
      { variables: [trust] },
    );
    const engine = new StoryEngine(story);
    engine.start();
    engine.advance();
    const saved = engine.state;
    engine.choose(0);
    engine.setVariable('trust', 9);
    engine.restore(JSON.parse(JSON.stringify(saved)) as typeof saved);
    expect(engine.state).toEqual(saved);
    expect(show(engine.choose(0))).toBe('x');
    expect(engine.state.variables).toEqual({ trust: 1 });
  });

  it('gives a state saved by an older version the variables it lacks', () => {
    const coal = variable('coal', 5);
    const { story } = novel({ a: [p('{coal}')] }, { variables: [trust, coal] });
    const engine = new StoryEngine(story);
    const { state } = engine;
    engine.restore({ ...state, variables: { trust: 3 } });
    expect(engine.state.variables).toEqual({ trust: 3, coal: 5 });
  });

  it('reads what is below a menu once, however often a passage jumps back to it', () => {
    const compiled = novel(
      {
        a: [
          jump('hub'),
          passage('hub'),
          choice('Ask', { target: 'ask' }),
          choice('Leave'),
          step('set', { effects: 'trust += 1' }),
          p('Goodbye'),
          passage('ask'),
          p('Answer'),
          jump('hub'),
        ],
      },
      { variables: [trust] },
    );
    const told = playThrough(compiled, ['Ask', 'Ask', 'Leave']);
    expect(told.filter((line) => line === 'Answer')).toHaveLength(2);
    expect(told.slice(-2)).toEqual(['Goodbye', 'THE END']);
    expect(told.filter((line) => line === 'Goodbye')).toHaveLength(1);
  });

  it('still returns to the menu before the one it comes back to', () => {
    const compiled = novel({
      a: [
        choice('In', { target: 'hub' }),
        p('Outside'),
        passage('hub'),
        choice('Ask', { target: 'ask' }),
        choice('Leave'),
        passage('ask'),
        choice('Again', { target: 'hub' }),
      ],
    });
    const told = playThrough(compiled, ['In', 'Ask', 'Again', 'Leave']);
    expect(told.slice(-2)).toEqual(['Outside', 'THE END']);
    expect(told.filter((line) => line === 'Outside')).toHaveLength(1);
  });

  it('keeps a line in its own scene when the menu is in the next', () => {
    const { story } = novel({
      a: [p('Follow me'), step('background', { src: 'cellar.png' }), choice('Pick')],
    });
    const engine = new StoryEngine(story);
    engine.start();
    engine.advance();
    expect(engine.menuAhead()).toBeNull();
    expect(engine.state.background).toBe('');
    expect(engine.advance().type).toBe('menu');
    expect(engine.state.background).toBe('cellar.png');
  });

  it('looks ahead for a menu without moving past anything else', () => {
    const { story } = novel({
      a: [p('Line'), choice('Pick'), p('Next'), p('Last')],
    });
    const engine = new StoryEngine(story);
    engine.start();
    expect(engine.menuAhead()).toBeNull();
    engine.advance();
    expect(engine.menuAhead()?.type).toBe('menu');
    expect(show(engine.choose(0))).toBe('Next');
    expect(engine.menuAhead()).toBeNull();
    expect(show(engine.advance())).toBe('Last');
  });

  it('ignores a pick that is not on the menu', () => {
    const { story } = novel({ a: [p('One'), p('Two')] });
    const engine = new StoryEngine(story);
    engine.start();
    expect(show(engine.choose(4))).toBe('One');
  });
});

describe('starting part way', () => {
  const { story } = novel({
    a: [step('background', { src: 'pad.png' }), p('x'), passage('p'), p('Here')],
    b: [p('Two')],
  });
  const at = (chapter: string, id?: string) => {
    const engine = new StoryEngine(story);
    return {
      moment: show(engine.startAt(chapter, id)),
      background: engine.state.background,
    };
  };

  it('starts at a chapter or passage, with the backdrop set above it', () => {
    expect(at('a', 'p')).toEqual({ moment: 'Here', background: 'pad.png' });
    expect(at('b')).toEqual({ moment: '# Chapter b', background: '' });
    expect(at('gone')).toMatchObject({ moment: '# Chapter a' });
  });
});

describe('the stage', () => {
  const entry = (key: string, extra = {}) => ({
    key: `name:${key}`,
    color: '',
    side: 'auto' as const,
    portrait: `${key}.png`,
    expressions: [],
    ...extra,
  });
  const three = [say('Juno', '1'), say('Dubs', '2'), say('Val', '3')];

  function stageAfter(blocks: Parameters<typeof novel>[0][string], config = {}): unknown {
    const { story } = novel(
      { a: blocks },
      { cast: [entry('juno'), entry('dubs'), entry('val')], ...config },
    );
    const engine = new StoryEngine(story);
    let moment: StoryMoment = engine.start();
    let stage = {};
    while (moment.type !== 'end') {
      stage = engine.state.stage;
      moment = engine.advance();
    }
    return Object.fromEntries(
      Object.entries(stage as Record<string, { image: string }>).map(([k, v]) => [k, v.image]),
    );
  }

  it('fills left, then right, then replaces whoever is not being answered', () => {
    expect(stageAfter(three.slice(0, 2))).toEqual({
      left: 'juno.png',
      right: 'dubs.png',
    });
    expect(stageAfter(three)).toEqual({ left: 'val.png', right: 'dubs.png' });
    expect(stageAfter([...three.slice(0, 2), say('Juno', '3'), say('Val', '4')])).toEqual({
      left: 'juno.png',
      right: 'val.png',
    });
  });

  it('keeps the right for the protagonist', () => {
    expect(stageAfter(three, { protagonist: 'name:dubs' })).toEqual({
      left: 'val.png',
      right: 'dubs.png',
    });
  });

  it('honours fixed sides and leaves out unseen and hidden speakers', () => {
    const cast = [entry('juno', { side: 'right' }), entry('dubs', { side: 'none' })];
    expect(
      stageAfter([...three, say('Juno', '4', '', { extension: 'vo' })], {
        cast,
      }),
    ).toEqual({
      right: 'juno.png',
    });
  });

  it('picks the expression that the note mentions', () => {
    const cast = [entry('juno', { expressions: [{ name: 'Wry', image: 'wry.png' }] })];
    expect(stageAfter([say('Juno', '1', 'a wry look')], { cast })).toEqual({
      left: 'wry.png',
    });
    expect(stageAfter([say('Juno', '1', 'flat')], { cast })).toEqual({
      left: 'juno.png',
    });
  });

  it.each([
    ['unhappy', 'unhappy.png'],
    ['HAPPY', 'happy.png'],
    ['happily', 'juno.png'],
    ['unwell', 'juno.png'],
    ['très-happy, unwell', 'happy.png'],
    ['とても悲しい', 'sad.png'],
  ])('finds whole beginnings of words in the note "%s"', (note, image) => {
    const names = ['happy', 'unhappy', 'well', '悲しい'];
    const files = ['happy', 'unhappy', 'well', 'sad'];
    const expressions = names.map((name, i) => ({ name, image: `${files[i]}.png` }));
    const cast = [entry('juno', { expressions })];
    expect(stageAfter([say('Juno', '1', note)], { cast })).toEqual({ left: image });
  });

  it('is cleared by a scene break', () => {
    expect(stageAfter([say('Juno', '1'), { type: 'horizontal_rule' }, p('Later')])).toEqual({});
  });
});

describe('resumeAt', () => {
  it('forgets what was done in the chapter that begins again', () => {
    const { story } = novel(
      {
        a: [choice('Buy', { effects: 'coins -= 6', target: 'lamp' }), passage('lamp'), p('Lit')],
        b: [step('set', { effects: 'coins += 1' }), p('Two')],
      },
      { variables: [variable('coins', 10)] },
    );
    const before = new StoryEngine(story);
    before.start();
    before.advance();
    before.choose(0);
    expect(before.state.variables).toEqual({ coins: 4 });
    const again = new StoryEngine(story);
    again.resumeAt('a', before.state.entry);
    expect(again.state).toMatchObject({ variables: { coins: 10 }, seen: { a: 1 } });

    before.advance();
    before.advance();
    expect(before.state.variables).toEqual({ coins: 5 });
    again.resumeAt('b', before.state.entry);
    expect(again.state).toMatchObject({
      variables: { coins: 4 },
      seen: { a: 1, 'a#lamp': 1, b: 1 },
    });
  });

  it('starts a chapter with what an earlier version remembered', () => {
    const { story } = novel(
      { a: [p('One')], b: [p('Two')] },
      { variables: [variable('trust', 0), variable('fresh', 5)] },
    );
    const before = new StoryEngine(story);
    before.start();
    before.setVariable('trust', 3);
    before.setVariable('gone', true);
    const entry = { ...before.state, chapter: 1 };
    const engine = new StoryEngine(story);
    expect(show(engine.resumeAt('b', entry))).toBe('# Chapter b');
    expect(engine.state.variables).toEqual({ trust: 3, fresh: 5 });
    expect(engine.state.seen).toEqual({ a: 1, b: 1 });
    expect(show(engine.resumeAt('missing', entry))).toBe('# Chapter a');
  });
});
