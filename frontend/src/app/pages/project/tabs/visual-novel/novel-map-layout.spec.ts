import {
  buildStoryGraph,
  compileNovel,
  createNovelConfig,
  type DocNode,
} from '@inkweld/visual-novel';
import { describe, expect, it } from 'vitest';

import {
  choice,
  jump,
  p,
  passage,
} from '../../../../../../../packages/inkweld-visual-novel/test/helpers';
import { layOutNovel, type NovelMap } from './novel-map-layout';

function mapOf(chapters: Record<string, DocNode[]>): NovelMap {
  const ids = Object.keys(chapters);
  const { story } = compileNovel({
    id: 'novel',
    name: 'Novel',
    config: { ...createNovelConfig(), chapters: ids },
    chapters: ids.map(id => ({ id, title: id, content: chapters[id] })),
  });
  return layOutNovel(ids, buildStoryGraph(story));
}

const cardsOf = (map: NovelMap) =>
  Object.fromEntries(
    map.lanes.flatMap(lane => lane.cards.map(card => [card.id, card]))
  );
const linksOf = (map: NovelMap) => map.links.map(l => `${l.from}>${l.to}`);

describe('layOutNovel', () => {
  it('puts passages in columns by how far they are from the opening', () => {
    const cards = cardsOf(
      mapOf({
        a: [
          p('Hi'),
          choice('One', { target: 'one' }),
          choice('Two', { target: 'two' }),
          passage('one'),
          p('1'),
          choice('Deep', { target: 'deep' }),
          passage('two'),
          p('2'),
          passage('deep'),
          p('3'),
        ],
      })
    );
    expect(cards['a#one'].x).toBeGreaterThan(cards['a'].x);
    expect(cards['a#two'].x).toBe(cards['a#one'].x);
    expect(cards['a#two'].y).toBeGreaterThan(cards['a#one'].y);
    expect(cards['a#deep'].x).toBeGreaterThan(cards['a#one'].x);
  });

  it('keeps cards near the ones that lead to them', () => {
    const cards = cardsOf(
      mapOf({
        a: [
          choice('One', { target: 'one' }),
          choice('Two', { target: 'two' }),
          passage('from-two'),
          p('x'),
          passage('one'),
          choice('Go', { target: 'from-one' }),
          passage('two'),
          choice('Go', { target: 'from-two' }),
          passage('from-one'),
          p('x'),
        ],
      })
    );
    expect(cards['a#from-one'].y).toBeLessThan(cards['a#from-two'].y);
  });

  it('draws lines within a column beside the cards, not across them', () => {
    const map = mapOf({
      a: [
        choice('One', { target: 'one' }),
        choice('Two', { target: 'two' }),
        choice('Three', { target: 'three' }),
        passage('one'),
        jump('three'),
        passage('two'),
        p('2'),
        passage('three'),
        p('3'),
      ],
    });
    const cards = cardsOf(map);
    expect(cards['a#three'].x).toBe(cards['a#one'].x);
    const { path } = map.links.find(
      link => link.from === 'a#one' && link.to === 'a#three'
    )!;
    // Both ends and both control points: never right of the cards' left edge.
    const xs = [...path.matchAll(/(-?[\d.]+) -?[\d.]+/g)].map(m =>
      Number(m[1])
    );
    expect(Math.max(...xs)).toBeLessThanOrEqual(cards['a#one'].x);
  });

  it('stacks the chapters and links one to the next', () => {
    const map = mapOf({ a: [p('Hi')], b: [p('Bye')] });
    expect(map.lanes[1].top).toBeGreaterThan(
      map.lanes[0].top + map.lanes[0].height
    );
    expect(linksOf(map)).toContain('a>b');
  });

  it('shows each named ending once in a chapter', () => {
    const map = mapOf({
      a: [
        choice('One', { target: 'one' }),
        choice('Two', { target: 'two' }),
        choice('Leave', { target: '@end' }),
        passage('one'),
        jump('@end', { label: 'Home' }),
        passage('two'),
        jump('@end', { label: 'Home' }),
      ],
    });
    const endings = map.lanes[0].cards.filter(card => !card.node);
    expect(endings.map(card => card.ending).sort()).toEqual(['', 'Home']);
  });

  it('marks the way back instead of drawing it', () => {
    const map = mapOf({
      a: [
        passage('hub'),
        choice('Ask', { target: 'ask' }),
        choice('Other', { target: 'other' }),
        choice('Third', { target: 'third' }),
        passage('ask'),
        jump('hub'),
        passage('other'),
        jump('@choices'),
        passage('third'),
        p('Runs out.'),
      ],
    });
    const cards = cardsOf(map);
    expect(linksOf(map)).not.toContain('a#ask>a#hub');
    for (const id of ['a#ask', 'a#other', 'a#third']) {
      expect(cards[id].returns, id).toBe(true);
    }
    expect(cards['a#hub'].returns).toBe(false);
  });

  it('draws the way there when the next passage offers a way back', () => {
    const map = mapOf({
      a: [
        passage('hall'),
        jump('cellar'),
        passage('cellar'),
        choice('Back up', { target: 'hall' }),
      ],
    });
    expect(linksOf(map)).toContain('a#hall>a#cellar');
    expect(cardsOf(map)['a#hall'].returns).toBe(false);
  });

  it('draws one of two jumps back and forth', () => {
    const map = mapOf({ a: [p('One')], b: [p('Two'), jump('chapter:a')] });
    expect(linksOf(map)).toEqual(['a>b']);
  });

  it('keeps a lane for a chapter that could not be read', () => {
    const map = layOutNovel(['gone'], { nodes: [], links: [], endings: [] });
    expect(map.lanes).toHaveLength(1);
    expect(map.lanes[0].cards).toEqual([]);
    expect(map.height).toBeGreaterThan(0);
  });
});
