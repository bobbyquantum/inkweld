import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Element, ElementType } from '@inkweld/index';
import { GREGORIAN_SYSTEM } from '@models/time-system';
import { ProjectStateService } from '@services/project/project-state.service';
import { TIMELINE_CONFIG_META_KEY } from '@services/timeline/timeline.service';
import { beforeEach, describe, expect, it } from 'vitest';

import { StoryTimelinesService } from './story-timelines.service';

function element(id: string, config: unknown, type = ElementType.Timeline) {
  const text = typeof config === 'string' ? config : JSON.stringify(config);
  return {
    id,
    name: id,
    type,
    metadata: { [TIMELINE_CONFIG_META_KEY]: text },
  } as unknown as Element;
}

const birth = {
  id: 'birth',
  title: 'Birth',
  trackId: 't',
  start: { systemId: 'gregorian', units: ['1990', '5', '12'] },
};

describe('StoryTimelinesService', () => {
  const elements = signal<Element[]>([]);
  let service: StoryTimelinesService;

  beforeEach(() => {
    elements.set([]);
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProjectStateService, useValue: { elements } },
      ],
    });
    service = TestBed.inject(StoryTimelinesService);
  });

  it('lists the timelines that have a calendar', () => {
    elements.set([
      element('main', { timeSystemId: 'gregorian', events: [birth] }),
      element('unset', { timeSystemId: '' }),
      element('note', { timeSystemId: 'gregorian' }, ElementType.Item),
    ]);
    expect(service.timelines().map(t => t.id)).toEqual(['main']);
    expect(service.timelines()[0].events).toEqual([birth]);
    expect(service.timelines()[0].eras).toEqual([]);
  });

  it('survives damaged data', () => {
    elements.set([
      element('broken', '{nope'),
      element('null', 'null'),
      element('odd', {
        timeSystemId: 'gregorian',
        events: [null, 3, { id: 4 }, birth],
        eras: 'none',
      }),
    ]);
    expect(service.timelines().map(t => t.id)).toEqual(['odd']);
    expect(service.timelines()[0].events).toEqual([birth]);
    expect(service.timelines()[0].eras).toEqual([]);
  });

  it('does not parse unchanged timelines again', () => {
    const main = element('main', {
      timeSystemId: 'gregorian',
      events: [birth],
    });
    elements.set([main]);
    const before = service.timelines()[0].events[0];
    elements.set([{ ...main, name: 'Renamed' }]);
    expect(service.timelines()[0].name).toBe('Renamed');
    expect(service.timelines()[0].events[0]).toBe(before);
  });

  it('keeps the same timeline while other elements change', () => {
    const main = element('main', {
      timeSystemId: 'gregorian',
      events: [birth],
    });
    elements.set([main]);
    const before = service.timelines()[0];
    elements.set([{ ...main }, element('other', { timeSystemId: 'moon' })]);
    expect(service.timelines()[0]).toBe(before);
  });

  it('offers only timelines in the calendar with something on them', () => {
    elements.set([
      element('main', { timeSystemId: 'gregorian', events: [birth] }),
      element('empty', { timeSystemId: 'gregorian', events: [] }),
      element('other', { timeSystemId: 'moon', events: [birth] }),
    ]);
    expect(service.withContent(GREGORIAN_SYSTEM).map(t => t.id)).toEqual([
      'main',
    ]);
  });
});
