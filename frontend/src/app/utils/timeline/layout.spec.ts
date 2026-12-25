import { ISO_YEAR_SYSTEM, RELATIVE_YEARS_SYSTEM } from '@models/time-system';
import {
  createDefaultTimelineConfig,
  type TimelineConfig,
  type TimelineEvent,
} from '@models/timeline.model';
import { describe, expect, it } from 'vitest';

import { dragRange } from './drag';
import { applyEdit, diffTimeline } from './history';
import { type LayoutItem, layoutTrack, stackSpans } from './layout';
import { textWidth } from './text-width';

const moment = (id: string, x: number): LayoutItem => ({
  id,
  x,
  length: 0,
  labelWidth: 100,
});

describe('layoutTrack', () => {
  it('keeps events that do not collide in one row', () => {
    const layout = layoutTrack([moment('a', 0), moment('b', 120)], 4);
    expect(layout.laneCount).toBe(1);
  });

  it('stacks events whose labels would overlap', () => {
    const layout = layoutTrack([moment('b', 50), moment('a', 0)], 4);
    expect(layout.placed.map(p => [p.id, p.lane])).toEqual([
      ['a', 0],
      ['b', 1],
    ]);
  });

  it('puts a label inside a bar only when it fits', () => {
    const layout = layoutTrack(
      [
        { id: 'long', x: 0, length: 300, labelWidth: 100 },
        { id: 'short', x: 400, length: 20, labelWidth: 100 },
        // Clear of the short bar, but not of its label.
        moment('next', 440),
      ],
      4
    );
    expect(layout.placed).toEqual([
      { id: 'long', lane: 0, labelInside: true },
      { id: 'short', lane: 0, labelInside: false },
      { id: 'next', lane: 1, labelInside: false },
    ]);
  });

  it('gathers what does not fit into clusters', () => {
    const items = Array.from({ length: 10 }, (_, i) => moment(`e${i}`, i));
    const layout = layoutTrack([...items, moment('far', 90)], 3);
    expect(layout.placed).toHaveLength(3);
    expect(layout.clusters.map(c => c.ids.length)).toEqual([7, 1]);
    expect(layout.laneCount).toBe(4);
  });

  it('gives events at the same time as all others rows of their own', () => {
    const items = Array.from({ length: 9 }, (_, i) => moment(`e${i}`, 0));
    const layout = layoutTrack([...items, moment('next', 20)], 3, true);
    expect(layout.placed.map(p => p.lane)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    // Zooming in parts this one from the others.
    expect(layout.clusters.map(c => c.ids)).toEqual([['next']]);
    expect(layoutTrack(items, 3).placed).toHaveLength(3);
  });

  it('shows an event during more ranges than a track has rows', () => {
    const ranges = Array.from({ length: 4 }, (_, i) => ({
      ...moment(`r${i}`, i * 10),
      length: 500,
    }));
    const layout = layoutTrack([...ranges, moment('during', 200)], 4, true);
    expect(layout.placed).toHaveLength(5);
    expect(layout.clusters).toEqual([]);
  });

  it('keeps events on one date in the order they are given', () => {
    const items = ['z', 'a', 'm'].map(id => moment(id, 0));
    expect(layoutTrack(items, 4).placed.map(p => p.id)).toEqual([
      'z',
      'a',
      'm',
    ]);
  });

  it('does not depend on where the view is', () => {
    const items = Array.from({ length: 30 }, (_, i) => moment(`e${i}`, i * 33));
    const shifted = items.map(item => ({ ...item, x: item.x - 5000 }));
    expect(layoutTrack(shifted, 5).placed).toEqual(
      layoutTrack(items, 5).placed
    );
  });
});

describe('stackSpans', () => {
  it('gives overlapping eras their own rows and reuses free ones', () => {
    const lanes = stackSpans([
      { id: 'c', start: 20n, end: 30n },
      { id: 'a', start: 0n, end: 20n },
      { id: 'b', start: 10n, end: 40n },
    ]);
    expect(Object.fromEntries(lanes)).toEqual({ a: 0, b: 1, c: 0 });
  });
});

describe('dragRange', () => {
  const year = { level: 0, stride: 10 };
  const range = { start: 100n, end: 105n };

  it('moves without changing the length, snapping the start', () => {
    expect(dragRange('move', range, 13n, ISO_YEAR_SYSTEM, year)).toEqual({
      start: 110n,
      end: 115n,
    });
    expect(dragRange('move', range, 13n, ISO_YEAR_SYSTEM, null)).toEqual({
      start: 113n,
      end: 118n,
    });
  });

  it('leaves an item that was not moved alone, even off a boundary', () => {
    const odd = { start: 103n, end: 104n };
    expect(dragRange('move', odd, 0n, ISO_YEAR_SYSTEM, year)).toBe(odd);
  });

  it('never resizes an item to nothing', () => {
    expect(
      dragRange('resize-start', range, 50n, ISO_YEAR_SYSTEM, year)
    ).toEqual({ start: 104n, end: 105n });
    expect(dragRange('resize-end', range, -50n, ISO_YEAR_SYSTEM, null)).toEqual(
      { start: 100n, end: 101n }
    );
  });

  it("stops at the calendar's first date", () => {
    const early = { start: 3n, end: 8n };
    for (const step of [null, { level: 0, stride: 10 }]) {
      expect(
        dragRange('move', early, -50n, RELATIVE_YEARS_SYSTEM, step)
      ).toEqual({ start: 1n, end: 6n });
      expect(
        dragRange('resize-start', early, -50n, RELATIVE_YEARS_SYSTEM, step)
      ).toEqual({ start: 1n, end: 8n });
    }
  });
});

describe('timeline history', () => {
  const event = (id: string, title: string): TimelineEvent => ({
    id,
    title,
    trackId: 't',
    start: { systemId: 'iso-year', units: ['1'] },
  });
  const base: TimelineConfig = {
    ...createDefaultTimelineConfig('x'),
    tracks: [{ ...createDefaultTimelineConfig('x').tracks[0], id: 't' }],
    events: [event('a', 'A'), event('b', 'B')],
  };

  it('undoes and redoes an edit without touching later changes by others', () => {
    const edited = {
      ...base,
      events: [event('a', 'A2'), event('c', 'C')],
    };
    const edit = diffTimeline(base, edited);
    expect(edit).toHaveLength(3);
    const withRemote = {
      ...edited,
      events: [...edited.events, event('d', 'From someone else')],
    };
    const undone = applyEdit(withRemote, edit, 'undo');
    expect(undone.events.map(e => e.title).sort()).toEqual([
      'A',
      'B',
      'From someone else',
    ]);
    const redone = applyEdit(undone, edit, 'redo');
    expect(redone.events.map(e => e.title).sort()).toEqual([
      'A2',
      'C',
      'From someone else',
    ]);
  });

  it('puts back only what the edit changed about an item', () => {
    const moved = { ...event('a', 'A'), trackId: 'u', color: 'red' };
    const edit = diffTimeline(
      { ...base, events: [event('a', 'A')] },
      { ...base, events: [moved] }
    );
    const track = (id: string) => ({ ...base.tracks[0], id });
    const renamed = {
      ...base,
      tracks: [track('t'), track('u')],
      events: [{ ...moved, title: 'Renamed' }],
    };
    const undone = applyEdit(renamed, edit, 'undo');
    expect(undone.events).toEqual([event('a', 'Renamed')]);
    expect(applyEdit(undone, edit, 'redo').events).toEqual(renamed.events);
  });

  it('never leaves an event without a track', () => {
    const track = { ...base.tracks[0], id: 't' };
    const added = { ...track, id: 'added' };
    const before = { ...base, tracks: [track], events: [] };
    const addTrack = diffTimeline(before, {
      ...before,
      tracks: [track, added],
    });
    const used = {
      ...before,
      tracks: [track, added],
      events: [{ ...event('a', 'A'), trackId: 'added' }],
    };
    expect(applyEdit(used, addTrack, 'undo').tracks).toEqual([track, added]);

    const removeEvent = diffTimeline(used, { ...used, events: [] });
    expect(applyEdit(before, removeEvent, 'undo').events[0].trackId).toBe('t');
  });

  it('sees no change between equal timelines', () => {
    expect(diffTimeline(base, structuredClone(base))).toEqual([]);
  });

  it('never leaves a timeline without a track', () => {
    const edit = diffTimeline({ ...base, tracks: [] }, base);
    expect(applyEdit(base, edit, 'undo').tracks).toEqual(base.tracks);
  });
});

describe('textWidth', () => {
  it('measures, or estimates, a width that grows with the text', () => {
    expect(textWidth('long label', '12px x')).toBeGreaterThan(
      textWidth('long', '12px x')
    );
  });
});
