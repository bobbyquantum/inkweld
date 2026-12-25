import { type MenuOption, plainText, type Story } from '@inkweld/visual-novel';
import { describe, expect, it } from 'vitest';

import { ReadingSession, revisionOf } from './session';
import {
  brokenStorage,
  choice,
  jump,
  memoryStorage,
  novel,
  p,
  passage,
  said,
  say,
  step,
  variable,
} from './testing';
import { type PlayerStorage } from './types';

const trust = variable('trust', 0, { shown: true });

function open(story: Story, storage: PlayerStorage | null = null) {
  return new ReadingSession(story, revisionOf(story), storage);
}

function log(session: ReadingSession): string[] {
  return session.log.map(said);
}

function option(session: ReadingSession, text: string): MenuOption {
  const found = session.frame?.menu?.find(o => plainText(o.text) === text);
  if (!found) throw new Error(`No option "${text}"`);
  return found;
}

/** One question with two answers, then a line. */
const { story: question } = novel(
  {
    a: [
      p('Rain.'),
      say('Juno', 'Coming?'),
      choice('Yes', { effects: 'trust += 1' }),
      choice('Pay', { when: 'trust >= 5' }),
      p('We walk.'),
    ],
  },
  { variables: [trust] }
);

describe('moving through a story', () => {
  it('shows one thing after another and stops at the end', () => {
    const session = open(novel({ a: [p('One'), p('Two')] }).story);
    expect(session.frame).toBeUndefined();
    session.advance();
    expect(session.log).toEqual([]);

    session.start({});
    expect(session.chapterTitle).toBe('Chapter a');
    session.advance();
    expect(said(session.frame?.moment)).toBe('One');
    session.advance();
    session.advance();
    expect(session.isOver).toBe(true);

    const last = session.frame;
    session.advance();
    expect(session.frame).toBe(last);
    expect(log(session)).toEqual(['# Chapter a', 'One', 'Two', 'END']);
  });

  it('shows a menu together with the line before it', () => {
    const session = open(question);
    session.start({});
    session.advance();
    expect(session.frame?.menu).toBeNull();
    session.advance();
    expect(said(session.frame?.moment)).toBe('Coming?');
    expect(session.frame?.menu?.map(o => plainText(o.text))).toEqual([
      'Yes',
      'Pay',
    ]);

    const waiting = session.frame;
    session.advance();
    expect(session.frame).toBe(waiting);
  });

  it('shows a menu alone when no line comes before it', () => {
    const session = open(novel({ a: [choice('Go')] }).story);
    session.start({});
    session.advance();
    expect(session.frame?.moment).toBeNull();
    expect(session.frame?.menu).toHaveLength(1);
    expect(log(session)).toEqual(['# Chapter a']);
  });

  it('logs what was picked and tells what it changed', () => {
    const session = open(question);
    session.start({});
    session.advance();
    session.advance();
    const yes = option(session, 'Yes');
    session.choose(yes);
    expect(log(session).slice(-3)).toEqual(['Coming?', '> Yes', 'We walk.']);
    expect(session.frame?.changes).toEqual([{ name: 'trust', from: 0, to: 1 }]);

    // There is no menu any more, so a late press does nothing.
    session.choose(yes);
    expect(log(session)).toHaveLength(5);
  });

  it('does not take a choice that is greyed out', () => {
    const session = open(question);
    session.start({});
    session.advance();
    session.advance();
    const before = session.frame;
    session.choose(option(session, 'Pay'));
    expect(session.frame).toBe(before);
    expect(log(session)).not.toContain('> Pay');
  });

  it('reports a story that goes round in circles as over', () => {
    const session = open(novel({ a: [passage('p'), jump('p')] }).story);
    session.start({});
    session.advance();
    expect(session.frame?.moment?.type).toBe('stuck');
    expect(session.isOver).toBe(true);
  });

  it('starts at a chapter or passage, dropping what was read before', () => {
    const { story } = novel({
      a: [p('One')],
      b: [p('Opening'), passage('mid'), p('Middle')],
    });
    const session = open(story);
    session.start({});
    session.advance();
    session.startAt({ chapterId: 'b', passageId: 'mid' });
    expect(log(session)).toEqual(['Middle']);
    expect(session.chapterTitle).toBe('Chapter b');
    expect(session.canGoBack).toBe(false);

    session.startAt({ chapterId: 'b' });
    expect(log(session)).toEqual(['# Chapter b']);
  });
});

describe('going back', () => {
  it('undoes a choice, with its effects and its place in the log', () => {
    const session = open(question);
    session.start({});
    session.advance();
    session.advance();
    session.choose(option(session, 'Yes'));

    session.back();
    expect(session.engine.state.variables).toEqual({ trust: 0 });
    expect(log(session)).toEqual(['# Chapter a', 'Rain.', 'Coming?']);
    expect(option(session, 'Yes').picked).toBe(false);

    // The story goes on from there as if nothing had happened.
    session.choose(option(session, 'Yes'));
    expect(session.engine.state.variables).toEqual({ trust: 1 });
    expect(log(session).slice(-2)).toEqual(['> Yes', 'We walk.']);
  });

  it('stops at the first thing shown', () => {
    const session = open(question);
    session.start({});
    session.advance();
    session.back();
    expect(session.canGoBack).toBe(false);
    session.back();
    expect(log(session)).toEqual(['# Chapter a']);
  });

  it('leaves the ending again', () => {
    const session = open(novel({ a: [p('One')] }).story);
    session.start({});
    session.advance();
    session.advance();
    session.back();
    expect(session.isOver).toBe(false);
    session.advance();
    expect(log(session)).toEqual(['# Chapter a', 'One', 'END']);
  });
});

describe('placeholders', () => {
  const { story } = novel(
    {
      a: [
        p('Hi {name}'),
        step('set', { effects: 'name = "Bo"' }),
        p('Now {name}, {trust}'),
        choice('I am {name}'),
      ],
    },
    { variables: [variable('name', 'Ace', { ask: true }), trust] }
  );

  it('keep what they said when it was said', () => {
    const session = open(story);
    session.start({ name: 'Dubs' });
    session.advance();
    session.advance();
    session.choose(option(session, 'I am Bo'));
    expect(log(session).slice(1, 4)).toEqual([
      'Hi Dubs',
      'Now Bo, 0',
      '> I am Bo',
    ]);
  });

  it('take an answer in braces for the words it is', () => {
    const session = open(story);
    session.start({ name: '{trust}' });
    session.advance();
    expect(log(session)[1]).toBe('Hi {trust}');
  });
});

describe('saving', () => {
  function readUntilQuestion(storage: PlayerStorage | null) {
    const session = open(question, storage);
    session.start({});
    session.advance();
    session.advance();
    return session;
  }

  it('continues the same story exactly where it was left', () => {
    const storage = memoryStorage();
    expect(open(question, storage).hasSave).toBe(false);
    const first = readUntilQuestion(storage);

    const second = open(question, storage);
    expect(second.hasSave).toBe(true);
    expect(second.resume()).toBe(true);
    expect(second.frame).toEqual(first.frame);
    expect(second.log).toEqual(first.log);
    expect(second.canGoBack).toBe(false);

    second.choose(option(second, 'Yes'));
    second.back();
    expect(log(second)).toEqual(log(first));
  });

  it('continues from the step gone back to', () => {
    const storage = memoryStorage();
    readUntilQuestion(storage).back();
    const session = open(question, storage);
    session.resume();
    expect(log(session)).toEqual(['# Chapter a', 'Rain.']);
  });

  it('continues a changed story at the start of the chapter', () => {
    const variables = [trust];
    const change = step('set', { effects: 'trust = 4' });
    const storage = memoryStorage();
    const old = open(
      novel({ a: [change], b: [p('One'), p('Two')] }, { variables }).story,
      storage
    );
    old.start({});
    old.advance();
    old.advance();

    const { story } = novel(
      { new: [p('Zero')], a: [change], b: [p('One, rewritten')] },
      { variables: [trust, variable('coins', 7)] }
    );
    const session = open(story, storage);
    expect(session.resume()).toBe(true);
    expect(log(session)).toEqual(['# Chapter b']);
    expect(session.engine.state.variables).toEqual({ trust: 4, coins: 7 });
    session.advance();
    expect(said(session.frame?.moment)).toBe('One, rewritten');
  });

  it('does not count twice what was done in the chapter that begins again', () => {
    const variables = [variable('coins', 10)];
    const buy = choice('Buy', { effects: 'coins -= 6' });
    const storage = memoryStorage();
    const old = open(
      novel({ a: [buy, p('Lit')], b: [p('lnog')] }, { variables }).story,
      storage
    );
    old.start({});
    old.advance();
    old.choose(option(old, 'Buy'));

    const corrected = novel(
      { a: [buy, p('Lit')], b: [p('long')] },
      { variables }
    );
    const session = open(corrected.story, storage);
    session.resume();
    expect(session.engine.state).toMatchObject({
      variables: { coins: 10 },
      seen: { a: 1 },
    });
  });

  it('starts from the first chapter when the saved one is gone', () => {
    const storage = memoryStorage();
    open(novel({ a: [p('One')] }).story, storage).start({});
    const session = open(novel({ z: [p('Else')] }).story, storage);
    session.resume();
    expect(log(session)).toEqual(['# Chapter z']);
  });

  it('is forgotten at the end, and kept again after going back', () => {
    const storage = memoryStorage();
    const session = readUntilQuestion(storage);
    session.choose(option(session, 'Yes'));
    session.advance();
    expect(session.isOver).toBe(true);
    expect(session.hasSave).toBe(false);
    expect(session.resume()).toBe(false);
    session.back();
    expect(session.hasSave).toBe(true);
  });

  it('keeps each story apart', () => {
    const storage = memoryStorage();
    readUntilQuestion(storage);
    expect(open({ ...question, id: 'other' }, storage).hasSave).toBe(false);
  });

  it('does without storage, or with one that throws', () => {
    for (const storage of [null, brokenStorage()]) {
      const session = readUntilQuestion(storage);
      expect(session.hasSave).toBe(false);
      expect(session.resume()).toBe(false);
      session.choose(option(session, 'Yes'));
      session.advance();
      expect(session.isOver).toBe(true);
    }
  });

  it('ignores a save it cannot read', () => {
    for (const text of ['{oops', '{}', '{"frame":{"state":{}}}', '7']) {
      const storage = memoryStorage({ [`inkweld-novel:${question.id}`]: text });
      expect(open(question, storage).hasSave).toBe(false);
    }
  });
});

describe('revisionOf', () => {
  it('changes with the steps and not with the looks', () => {
    const { story } = novel({ a: [p('One')] });
    const revision = revisionOf(story);
    expect(revisionOf(novel({ a: [p('One')] }).story)).toBe(revision);
    expect(revisionOf({ ...story, title: 'Renamed' })).toBe(revision);
    expect(revisionOf(novel({ a: [p('Two')] }).story)).not.toBe(revision);
  });
});
