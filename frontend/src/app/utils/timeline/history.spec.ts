import { RELATIVE_YEARS_SYSTEM, type TimePoint } from '@models/time-system';
import {
  createDefaultTimelineConfig,
  type TimelineConfig,
  type TimelineEvent,
} from '@models/timeline.model';
import { describe, expect, it } from 'vitest';

import { applyEdit, diffTimeline } from './history';

const at = (year: string): TimePoint => ({
  systemId: RELATIVE_YEARS_SYSTEM.id,
  units: [year],
});
const base = createDefaultTimelineConfig('timeline-1');
const war: TimelineEvent = {
  id: 'war',
  trackId: base.tracks[0].id,
  title: 'War',
  start: at('10'),
  end: at('14'),
};
const withEvents = (...events: TimelineEvent[]): TimelineConfig => ({
  ...base,
  events,
});

describe('timeline history after a collaborator edits too', () => {
  const moved = { ...war, start: at('20'), end: at('24') };
  const move = diffTimeline(withEvents(war), withEvents(moved));
  const undoOn = (event: TimelineEvent) =>
    applyEdit(withEvents(event), move, 'undo').events[0];

  it('keeps their other changes when a move is undone', () => {
    expect(undoOn({ ...moved, title: 'The War' })).toEqual({
      ...war,
      title: 'The War',
    });
  });

  it('keeps a newer move of theirs, whichever end they changed', () => {
    const again = { ...moved, start: at('30'), end: at('34') };
    expect(undoOn(again)).toEqual(again);
    const longer = { ...moved, end: at('29') };
    expect(undoOn(longer)).toEqual(longer);
  });

  it('keeps a date they marked as approximate', () => {
    const circa = { ...moved, start: { ...at('20'), circa: true } };
    expect(undoOn(circa)).toEqual({
      ...war,
      start: { ...at('10'), circa: true },
    });
  });

  it('keeps their newer value of the same property', () => {
    const renamed = diffTimeline(
      withEvents(war),
      withEvents({ ...war, title: 'Mine' })
    );
    const theirs = withEvents({ ...war, title: 'Theirs' });
    expect(applyEdit(theirs, renamed, 'undo')).toEqual(theirs);
    expect(applyEdit(theirs, renamed, 'redo')).toEqual(theirs);
  });

  it('does not bring back an event they deleted', () => {
    expect(applyEdit(withEvents(), move, 'undo').events).toEqual([]);
    expect(applyEdit(withEvents(), move, 'redo').events).toEqual([]);
  });

  it('adds and removes the end of an event', () => {
    const { end: _end, ...instant } = war;
    const shorten = diffTimeline(withEvents(war), withEvents(instant));
    const undone = applyEdit(withEvents(instant), shorten, 'undo');
    expect(undone.events).toEqual([war]);
    expect(applyEdit(undone, shorten, 'redo').events).toEqual([instant]);
  });

  it('keeps an event it added once someone else has written in it', () => {
    const add = diffTimeline(withEvents(), withEvents(war));
    const theirs = withEvents({ ...war, description: 'It began at dawn' });
    expect(applyEdit(theirs, add, 'undo')).toEqual(theirs);
    expect(applyEdit(withEvents(war), add, 'undo').events).toEqual([]);
  });

  it('does not delete again what someone else has changed since', () => {
    const remove = diffTimeline(withEvents(war), withEvents());
    const theirs = withEvents({ ...war, title: 'The War' });
    expect(applyEdit(theirs, remove, 'redo')).toEqual(theirs);
  });

  it('does not mind the order of properties', () => {
    const add = diffTimeline(withEvents(), withEvents(war));
    const reordered = Object.fromEntries(
      Object.entries(war).reverse()
    ) as unknown as TimelineEvent;
    expect(applyEdit(withEvents(reordered), add, 'undo').events).toEqual([]);
  });
});
