import { describe, expect, it } from 'vitest';

import { buildStoryGraph, checkNovel, countWords, type DocNode } from '../src';
import { choice, jump, novel, p, passage, say, step } from './helpers';

function graphOf(chapters: Record<string, DocNode[]>) {
  return buildStoryGraph(novel(chapters).story);
}
const links = (chapters: Record<string, DocNode[]>) =>
  graphOf(chapters).links.map(
    (l) => `${l.from} -${l.kind}-> ${l.to}${l.label ? ` (${l.label})` : ''}`,
  );
const unreachable = (chapters: Record<string, DocNode[]>) =>
  graphOf(chapters)
    .nodes.filter((n) => !n.reachable)
    .map((n) => n.id);

describe('story graph', () => {
  it('has a node for each opening and passage, with their size', () => {
    const { nodes } = graphOf({
      a: [
        say('Juno', 'Welcome to the station'),
        choice('Hi there', { target: 'p' }),
        passage('p', 'Ask'),
        p('x'.repeat(200)),
      ],
    });
    expect(nodes).toEqual([
      {
        id: 'a',
        chapterId: 'a',
        title: 'Chapter a',
        words: 6,
        lines: 1,
        choices: 1,
        preview: 'Welcome to the station',
        reachable: true,
      },
      {
        id: 'a#p',
        chapterId: 'a',
        passageId: 'p',
        title: 'Ask',
        words: 1,
        lines: 0,
        choices: 0,
        preview: `${'x'.repeat(90)}…`,
        reachable: true,
      },
    ]);
  });

  it('links choices, jumps and chapter ends', () => {
    expect(
      links({
        a: [choice('Go', { target: 'p' }), choice('Go', { target: 'p' }), passage('p'), p('x')],
        b: [p('x'), jump('@end', { label: 'Exiled' })],
      }),
    ).toEqual(['a -choice-> a#p (Go)', 'b -jump-> @end (Exiled)', 'a -jump-> b']);
  });

  it('leads on below a menu only when something comes back to it', () => {
    const story = (...answer: DocNode[]) =>
      links({
        a: [choice('Go', { target: 'p' }), passage('p'), ...answer],
        b: [p('x')],
      }).includes('a -jump-> b');
    expect(story(p('x'))).toBe(true);
    expect(story(jump('@choices'))).toBe(false);
    expect(story(jump('@end'))).toBe(false);
    expect(story(jump('@end', { when: 'x' }))).toBe(true);
    // Whatever the condition, both ways end the story.
    const both = [step('if', { when: 'x' }), jump('@end'), step('else'), jump('@end')];
    expect(story(...both, step('endif'))).toBe(false);
    // It hands over to a passage that comes back in its place.
    expect(story(jump('q'), passage('q'), p('x'))).toBe(true);
    expect(story(jump('q'), passage('q'), jump('chapter:b'))).toBe(false);
  });

  it('leads on when a menu can run out of choices', () => {
    const story = (attrs: Record<string, unknown>) =>
      links({
        a: [choice('Leave', { target: '@end', ...attrs })],
        b: [p('x')],
      });
    expect(story({ once: 'true' })).toContain('a -jump-> b');
    expect(story({ when: 'x' })).toContain('a -jump-> b');
    expect(story({})).not.toContain('a -jump-> b');
  });

  it('does not lead on from a chapter that always leaves another way', () => {
    expect(
      links({
        a: [jump('chapter:c')],
        b: [p('x')],
        c: [choice('End', { target: '@end' })],
      }),
    ).toEqual(['a -jump-> c', 'c -choice-> @end (End)', 'b -jump-> c']);
  });

  it('leads on when the way out is conditional', () => {
    expect(
      unreachable({
        a: [step('if', { when: 'seen("a") > 1' }), jump('chapter:c'), step('endif')],
        b: [choice('x', { target: 'chapter:c', once: 'true' })],
        c: [p('x')],
      }),
    ).toEqual([]);
  });

  it('leads on from a passage reached without a menu', () => {
    expect(
      unreachable({
        a: [jump('p'), passage('p'), jump('q'), passage('q'), p('x')],
        b: [p('y')],
      }),
    ).toEqual([]);
    expect(
      unreachable({
        a: [jump('chapter:c#p')],
        b: [p('x')],
        c: [p('no'), passage('p'), p('x')],
        d: [p('y')],
      }),
    ).toEqual(['b', 'c']);
  });

  it('leads on below a menu when a passage of another chapter comes back', () => {
    const chapters = {
      a: [choice('Ask', { target: 'chapter:c#ask' })],
      b: [p('x')],
      c: [p('no'), passage('ask'), p('x')],
      d: [p('y')],
    };
    expect(links(chapters)).toEqual(
      expect.arrayContaining([
        'a -choice-> c#ask (Ask)',
        'a -jump-> b',
        'b -jump-> c',
        'c -jump-> d',
        'd -jump-> @end',
      ]),
    );
    expect(unreachable({ ...chapters, c: [p('no'), passage('ask'), jump('@end')] })).toEqual([
      'b',
      'c',
      'd',
    ]);
  });

  it('knows a passage of its own chapter written with the chapter', () => {
    expect(
      links({
        a: [choice('Ask', { target: 'chapter:a#ask' }), passage('ask'), p('x')],
        b: [p('y')],
      }),
    ).toContain('a -jump-> b');
  });

  it('starts a chapter without an opening at its first passage', () => {
    expect(links({ a: [passage('p'), p('x')], b: [passage('q'), p('x')] })).toEqual([
      'a#p -jump-> b#q',
      'b#q -jump-> @end',
    ]);
  });

  it('lists the endings', () => {
    expect(
      graphOf({ a: [jump('@end', { label: 'Exiled', when: 'true' }), p('x')] }).endings,
    ).toEqual(['Exiled', '']);
    expect(graphOf({}).nodes).toEqual([]);
  });
});

describe('checking a novel', () => {
  it('adds what cannot be reached, after the errors', () => {
    const compiled = novel({
      a: [choice(''), jump('chapter:c'), passage('lost', 'Lost'), p('x')],
      b: [p('x')],
      c: [jump('gone')],
    });
    const issues = checkNovel(compiled, buildStoryGraph(compiled.story));
    expect(issues.map((i) => i.code)).toEqual([
      'brokenLink',
      'emptyChoice',
      'unreachablePassage',
      'unreachableChapter',
    ]);
    expect(issues[2]).toMatchObject({ passageId: 'lost', detail: 'Lost' });
  });
});

describe('countWords', () => {
  it('counts words with apostrophes and hyphens once', () => {
    expect(countWords("You can't miss the well-lit foundry — go.")).toBe(7);
    expect(countWords('…')).toBe(0);
  });
});
