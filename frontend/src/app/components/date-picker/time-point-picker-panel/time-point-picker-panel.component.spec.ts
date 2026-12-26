import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { GREGORIAN_SYSTEM, type TimeSystem } from '@models/time-system';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import type { PickedDate } from '../picked-date';
import {
  type StoryTimeline,
  StoryTimelinesService,
} from '../story-timelines.service';
import { TimePointPickerPanelComponent } from './time-point-picker-panel.component';

const at = (...units: string[]) => ({ systemId: 'gregorian', units });
const other: TimeSystem = { ...GREGORIAN_SYSTEM, id: 'other', name: 'Other' };
const chronicle: StoryTimeline = {
  id: 'main',
  name: 'Main',
  systemId: 'gregorian',
  tracks: [],
  events: [
    { id: 'birth', title: 'Birth', trackId: 't', start: at('1990', '5', '3') },
  ],
  eras: [],
};

describe('TimePointPickerPanelComponent', () => {
  let fixture: ComponentFixture<TimePointPickerPanelComponent>;
  let timelines: StoryTimeline[];
  let picked: PickedDate[];
  const done = vi.fn();
  const cleared = vi.fn();

  const el = (id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      `[data-testid="${id}"]`
    );
  const click = async (id: string) => {
    const target = el(id)!;
    (target.querySelector<HTMLElement>('button, input') ?? target).click();
    await fixture.whenStable();
  };

  async function setup(inputs: Record<string, unknown> = {}) {
    fixture = TestBed.createComponent(TimePointPickerPanelComponent);
    const all = {
      systems: [GREGORIAN_SYSTEM],
      systemId: 'gregorian',
      value: at('1990', '5', '12'),
      label: 'Pick a date: Born',
      ...inputs,
    };
    for (const [name, value] of Object.entries(all)) {
      fixture.componentRef.setInput(name, value);
    }
    picked = [];
    fixture.componentInstance.picked.subscribe(date => picked.push(date));
    fixture.componentInstance.done.subscribe(done);
    fixture.componentInstance.cleared.subscribe(cleared);
    await fixture.whenStable();
  }

  beforeEach(() => {
    done.mockClear();
    cleared.mockClear();
    timelines = [chronicle];
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), TimePointPickerPanelComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: StoryTimelinesService,
          useValue: {
            withContent: (system: TimeSystem) =>
              timelines.filter(t => t.systemId === system.id),
          },
        },
      ],
    });
  });

  it('closes once a day is chosen in the calendar', async () => {
    await setup();
    expect(el('date-calendar-value-3')!.querySelector('.dot')).not.toBeNull();
    await click('date-calendar-value-20');
    expect(picked).toEqual([
      { system: GREGORIAN_SYSTEM, point: at('1990', '5', '20') },
    ]);
    expect(done).toHaveBeenCalledOnce();
  });

  it('stays open while picking on the timeline', async () => {
    await setup();
    await click('date-picker-tab-timeline');
    expect(el('date-picker-summary')!.textContent.trim()).toBe('1990-May-12');
    await click('date-timeline-event-birth');
    expect(picked[0].point.units).toEqual(['1990', '5', '3']);
    expect(done).not.toHaveBeenCalled();
    await click('date-picker-done');
    expect(done).toHaveBeenCalledOnce();
  });

  it('has no timeline tab without a timeline in the calendar', async () => {
    timelines = [];
    await setup();
    expect(el('date-picker-tab-timeline')).toBeNull();
    expect(el('date-calendar-grid')).not.toBeNull();
  });

  it('offers a calendar system only when there are several', async () => {
    await setup();
    expect(el('date-picker-system')).toBeNull();
    await setup({ systems: [GREGORIAN_SYSTEM, other] });
    expect(el('date-picker-system')).not.toBeNull();
    fixture.componentInstance['selectedSystemId'].set('other');
    await fixture.whenStable();
    expect(el('date-picker-tab-timeline')).toBeNull();
  });

  it('marks dates as approximate when that is allowed', async () => {
    await setup();
    expect(el('date-picker-circa')).toBeNull();
    await setup({ allowCirca: true });
    await click('date-picker-circa');
    expect(picked[0].point).toEqual({
      ...at('1990', '5', '12'),
      circa: true,
    });
    await click('date-calendar-value-1');
    expect(picked[1].point.circa).toBe(true);
  });

  it('remembers approximate until a date is chosen', async () => {
    await setup({ allowCirca: true, value: null });
    await click('date-picker-circa');
    expect(picked).toEqual([]);
  });

  it('clears a date and closes', async () => {
    await setup();
    expect(el('date-picker-clear')).toBeNull();
    await setup({ allowClear: true });
    await click('date-picker-clear');
    expect(cleared).toHaveBeenCalledOnce();
    expect(done).toHaveBeenCalledOnce();
  });
});
