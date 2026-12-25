import { OverlayContainer } from '@angular/cdk/overlay';
import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { GREGORIAN_SYSTEM, type TimeSystem } from '@models/time-system';
import { beforeEach, describe, expect, it } from 'vitest';

import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { StoryTimelinesService } from '../story-timelines.service';
import { TimePointInputComponent } from './time-point-input.component';

const dropdowns: TimeSystem = {
  ...GREGORIAN_SYSTEM,
  unitInputMode: ['numeric', 'dropdown', 'numeric'],
};

describe('TimePointInputComponent', () => {
  let fixture: ComponentFixture<TimePointInputComponent>;
  let changes: string[][];

  const el = <T extends HTMLElement>(id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<T>(
      `[data-testid="start-${id}"]`
    );

  async function setup(inputs: Record<string, unknown> = {}) {
    fixture = TestBed.createComponent(TimePointInputComponent);
    const all = {
      system: GREGORIAN_SYSTEM,
      units: ['1990', '5', '12'],
      testIdPrefix: 'start',
      label: 'Start',
      ...inputs,
    };
    for (const [name, value] of Object.entries(all)) {
      fixture.componentRef.setInput(name, value);
    }
    changes = [];
    fixture.componentInstance.unitsChange.subscribe(u => changes.push(u));
    await fixture.whenStable();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), TimePointInputComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: StoryTimelinesService,
          useValue: { withContent: () => [] },
        },
      ],
    });
  });

  it('shows a box per unit and reports what is typed', async () => {
    await setup();
    const month = el<HTMLInputElement>('unit-1')!;
    expect(month.value).toBe('5');
    month.value = '7';
    month.dispatchEvent(new Event('input'));
    expect(changes).toEqual([['1990', '7', '12']]);
  });

  it('keeps a change made just before another', async () => {
    await setup();
    for (const [index, value] of ['2001', '2', '3'].entries()) {
      const box = el<HTMLInputElement>(`unit-${index}`)!;
      box.value = value;
      box.dispatchEvent(new Event('input'));
    }
    expect(changes.at(-1)).toEqual(['2001', '2', '3']);
  });

  it('fills in the units that are missing', async () => {
    await setup({ units: [] });
    const year = el<HTMLInputElement>('unit-0')!;
    year.value = '3';
    year.dispatchEvent(new Event('input'));
    expect(changes).toEqual([['3', '', '']]);
  });

  it('uses a dropdown where the calendar asks for one', async () => {
    await setup({ system: dropdowns });
    expect(el('unit-1')!.tagName.toLowerCase()).toBe('mat-select');
    expect(el('unit-1')!.textContent).toContain('May');
  });

  it('explains a value that does not exist', async () => {
    await setup();
    expect(el('unit-range')).toBeNull();
    await setup({ units: ['1990', '5', '31'] });
    expect(el('unit-range')!.textContent).toContain('30');
  });

  it('fills every unit from the picker', async () => {
    await setup();
    el('pick')!.click();
    await fixture.whenStable();
    TestBed.inject(OverlayContainer)
      .getContainerElement()
      .querySelector<HTMLElement>('[data-testid="date-calendar-value-20"]')!
      .click();
    expect(changes).toEqual([['1990', '5', '20']]);
  });

  it('is locked for readers', async () => {
    await setup({ readOnly: true });
    expect(el<HTMLInputElement>('unit-0')!.disabled).toBe(true);
    expect(el('pick')).toBeNull();
  });
});
