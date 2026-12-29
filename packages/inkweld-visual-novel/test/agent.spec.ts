import { describe, expect, it } from 'vitest';

import {
  type AgentElement,
  type ChapterSource,
  createNovelConfig,
  createNovelLook,
  describeNovel,
  describeNovelUpdate,
  type NovelConfig,
  planNovelUpdate,
  UPDATE_VISUAL_NOVEL_PROPERTIES,
} from '../src';
import { choice, jump, passage, say, variable } from './helpers';

const elements: AgentElement[] = [
  { id: 'ch1', name: 'Bait', type: 'ITEM' },
  { id: 'ch2', name: 'Switch', type: 'ITEM' },
  { id: 'juno', name: 'Juno', type: 'WORLDBUILDING' },
  { id: 'vn', name: 'Foundry', type: 'VISUAL_NOVEL' },
];

function plan(args: Record<string, unknown>, config: Partial<NovelConfig> = {}) {
  return planNovelUpdate({ ...createNovelConfig(), ...config }, args, elements);
}

function planned(args: Record<string, unknown>, config: Partial<NovelConfig> = {}): NovelConfig {
  const result = plan(args, config);
  if ('error' in result) throw new Error(result.error);
  return result.config;
}

function refusal(args: Record<string, unknown>, config: Partial<NovelConfig> = {}): string {
  const result = plan(args, config);
  if (!('error' in result)) throw new Error('was accepted');
  return result.error;
}

describe('describeNovel', () => {
  const chapters: ChapterSource[] = [
    {
      id: 'ch1',
      title: 'Bait',
      content: [
        say('J', 'Well then?', '', { speakerId: 'juno' }),
        choice('Where to?', { target: 'foundry' }),
        choice('Leave.', { target: '@end' }),
        passage('foundry', 'The foundry'),
        say('J', 'Down there.', '', { speakerId: 'juno' }),
        jump('@choices'),
        passage('lost'),
        choice('Go on', { target: 'nowhere', when: 'charm > 2' }),
      ],
    },
    { id: 'gone', title: 'gone', content: null },
  ];
  const view = describeNovel({
    elementId: 'vn',
    elementName: 'Foundry',
    config: { ...createNovelConfig(), chapters: ['ch1', 'gone'] },
    chapters,
    elements,
  });

  it('lists chapters with their passages', () => {
    expect(view.title).toBe('Foundry');
    expect(view.chapters).toEqual([
      {
        id: 'ch1',
        name: 'Bait',
        words: expect.any(Number) as number,
        choices: 3,
        reachable: true,
        passages: [
          {
            id: 'foundry',
            title: 'The foundry',
            words: 2,
            choices: 0,
            reachable: true,
          },
          { id: 'lost', title: 'lost', words: 2, choices: 1, reachable: false },
        ],
      },
      {
        id: 'gone',
        name: 'gone',
        words: 0,
        choices: 0,
        reachable: false,
        missing: true,
        passages: [],
      },
    ]);
  });

  it('returns links, endings and speakers by their current name', () => {
    expect(view.links).toContainEqual({
      from: 'ch1',
      to: 'ch1#foundry',
      kind: 'choice',
      label: 'Where to?',
      conditional: false,
    });
    expect(view.endings).toEqual(['']);
    expect(view.speakers).toEqual([{ key: 'id:juno', name: 'Juno' }]);
  });

  it('explains every issue, errors first', () => {
    expect(view.issues.map(({ severity, message }) => `${severity}: ${message}`)).toEqual([
      'error: the variable is not defined: charm',
      'error: the target does not exist: nowhere',
      'error: the chapter does not exist in the project or is not a document: gone',
      'warning: no choice or jump leads to the passage: lost',
    ]);
  });

  it('answers an update with the settings and issues only', () => {
    expect(describeNovelUpdate(view, ['title'])).toEqual({
      elementId: 'vn',
      elementName: 'Foundry',
      changed: ['title'],
      config: view.config,
      issues: view.issues,
    });
  });
});

describe('planNovelUpdate', () => {
  it('changes only what is given', () => {
    const before = { title: 'Old', author: 'Ada', chapters: ['ch1'] };
    const result = plan({ title: 'New', look: { theme: 'noir' } }, before);
    expect(result).toEqual({
      changed: ['title', 'look'],
      config: {
        ...createNovelConfig(),
        ...before,
        title: 'New',
        look: createNovelLook('noir'),
      },
    });
  });

  it('does not touch the config it is given', () => {
    const config = {
      ...createNovelConfig(),
      variables: [variable('trust', 1)],
    };
    const copy = JSON.parse(JSON.stringify(config)) as NovelConfig;
    planNovelUpdate(config, { variables: [{ name: 'trust', initial: 5 }] }, elements);
    expect(config).toEqual(copy);
  });

  it('needs something to change', () => {
    expect(refusal({ name: 'x' })).toContain('nothing to change');
  });

  it('has a change for every documented property', () => {
    const message = refusal({});
    for (const name of Object.keys(UPDATE_VISUAL_NOVEL_PROPERTIES)) {
      expect(message).toContain(name);
    }
  });

  it('takes chapters that are documents, once each', () => {
    expect(planned({ chapters: ['ch2', 'ch1'] }).chapters).toEqual(['ch2', 'ch1']);
    expect(planned({ chapters: [] }, { chapters: ['ch1'] }).chapters).toEqual([]);
    expect(refusal({ chapters: ['nope'] })).toContain('"nope" is not an element');
    expect(refusal({ chapters: ['juno'] })).toContain('not a document');
    expect(refusal({ chapters: ['ch1', 'ch1'] })).toContain('listed twice');
    expect(refusal({ chapters: 'ch1' })).toContain('must be a list');
  });

  describe('variables', () => {
    it('adds new ones, taking the type from the initial value', () => {
      const { variables } = planned({
        variables: [
          { name: 'trust', initial: 2, shown: true },
          { name: 'met', initial: false },
          { name: 'nick', type: 'text', ask: true, label: 'Your name' },
        ],
      });
      expect(variables).toEqual([
        variable('trust', 2, { shown: true }),
        variable('met', false),
        variable('nick', '', { ask: true, label: 'Your name' }),
      ]);
    });

    it('merges into an existing one and keeps the rest', () => {
      const before = [variable('trust', 2, { label: 'Trust' }), variable('met', false)];
      expect(
        planned({ variables: [{ name: 'trust', initial: 3 }] }, { variables: before }).variables,
      ).toEqual([variable('trust', 3, { label: 'Trust' }), variable('met', false)]);
    });

    it('drops ask when a text variable becomes a number', () => {
      const before = [variable('nick', 'Ace', { ask: true })];
      expect(
        planned({ variables: [{ name: 'nick', type: 'number' }] }, { variables: before }).variables,
      ).toEqual([variable('nick', 0)]);
    });

    it('removes before it adds, so a rename fits in one call', () => {
      const args = {
        removeVariables: ['trust'],
        variables: [{ name: 'faith', initial: 1 }],
      };
      expect(planned(args, { variables: [variable('trust', 1)] }).variables).toEqual([
        variable('faith', 1),
      ]);
      expect(refusal({ removeVariables: ['trust'] })).toContain('no variable "trust"');
    });

    it.each([
      [{ name: 'my trust', initial: 1 }, 'for example my_trust'],
      [{ name: 'and', initial: 1 }, 'cannot be a variable name'],
      [{ initial: 1 }, 'must be a string'],
      [{ name: 'a' }, 'needs a type or an initial value'],
      [{ name: 'a', initial: null }, 'needs a type'],
      [{ name: 'a', type: 'int' }, 'one of number, flag, text'],
      [{ name: 'a', type: 'number', initial: '3' }, 'must be a number'],
      [{ name: 'a', type: 'flag', ask: true }, 'only a text variable'],
      [{ name: 'a', initial: 1, shown: 'yes' }, 'true or false'],
      [{ name: 'a', default: 3 }, 'no field "default"'],
      ['trust', 'must be an object'],
    ])('refuses %j', (entry, message) => {
      expect(refusal({ variables: [entry] })).toContain(message);
    });
  });

  describe('cast and protagonist', () => {
    it('stores keys the way speeches produce them', () => {
      const config = planned({
        cast: [
          { key: 'juno', color: '#aabbcc' },
          {
            key: 'name: Mara ',
            side: 'left',
            expressions: [{ name: 'angry', image: 'media:1' }],
          },
        ],
        protagonist: 'name:YOU',
      });
      expect(config.cast).toEqual([
        {
          key: 'id:juno',
          color: '#aabbcc',
          side: 'auto',
          portrait: '',
          expressions: [],
        },
        {
          key: 'name:mara',
          color: '',
          side: 'left',
          portrait: '',
          expressions: [{ name: 'angry', image: 'media:1' }],
        },
      ]);
      expect(config.protagonist).toBe('name:you');
      expect(planned({ protagonist: '' }, config).protagonist).toBe('');
      expect(planned({ removeCast: ['id:juno'] }, config).cast).toHaveLength(1);
      expect(planned({ cast: [{ key: 'id:juno', color: '' }] }, config).cast[0].color).toBe('');
    });

    it('refuses keys and values that would do nothing', () => {
      expect(refusal({ protagonist: 'Juno' })).toContain('"id:<element id>"');
      expect(refusal({ protagonist: 'id:nobody' })).toContain('not an element');
      expect(refusal({ cast: [{ key: 'juno', color: 'red' }] })).toContain('#1f7a8c');
      expect(refusal({ cast: [{ key: 'juno', side: 'top' }] })).toContain('one of');
      expect(refusal({ removeCast: ['id:juno'] })).toContain('no cast entry');
    });
  });

  it('refuses a look that does not exist', () => {
    expect(refusal({ look: { layout: 'grid' } })).toContain('one of stage, scroll');
    expect(refusal({ look: { accent: 'red' } })).toContain('look.accent');
    expect(refusal({ look: { theme: 'gothic' } })).toContain('one of plain, classic');
    expect(refusal({ look: { boxOpacity: 120 } })).toContain('from 0 to 100');
    expect(refusal({ look: { effects: 'no' } })).toContain('true or false');
    expect(refusal({ look: { tone: 'dark' } })).toContain('no field "tone"');
  });

  it('changes parts of the look, and gives them back to the theme', () => {
    const own = planned({
      look: { theme: 'horror', accent: '#00ff00', boxOpacity: 40, choices: 'row', effects: false },
    });
    expect(own.look).toEqual({
      ...createNovelLook('horror'),
      accent: '#00ff00',
      boxOpacity: 40,
      choices: 'row',
      effects: false,
    });
    const back = planned(
      { look: { accent: '', boxOpacity: null, choices: '', effects: true } },
      own,
    );
    expect(back.look).toEqual(createNovelLook('horror'));
  });
});
