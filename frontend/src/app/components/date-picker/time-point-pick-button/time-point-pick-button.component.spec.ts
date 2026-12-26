import { OverlayContainer } from '@angular/cdk/overlay';
import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { GREGORIAN_SYSTEM } from '@models/time-system';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { StoryTimelinesService } from '../story-timelines.service';
import { TimePointPickButtonComponent } from './time-point-pick-button.component';

describe('TimePointPickButtonComponent', () => {
  let fixture: ComponentFixture<TimePointPickButtonComponent>;

  const button = () =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '[data-testid="date-pick"]'
    )!;
  const overlay = <T extends HTMLElement>(selector: string) =>
    TestBed.inject(OverlayContainer)
      .getContainerElement()
      .querySelector<T>(selector);
  const panel = () => overlay('[data-testid="date-picker-panel"]');
  const click = async (target: HTMLElement) => {
    target.click();
    await fixture.whenStable();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), TimePointPickButtonComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: StoryTimelinesService,
          useValue: { withContent: () => [] },
        },
      ],
    });
    fixture = TestBed.createComponent(TimePointPickButtonComponent);
    fixture.componentRef.setInput('systems', [GREGORIAN_SYSTEM]);
    fixture.componentRef.setInput('systemId', 'gregorian');
    fixture.componentRef.setInput('label', 'Pick a date: Born');
    fixture.componentRef.setInput('value', {
      systemId: 'gregorian',
      units: ['1990', '5', '12'],
    });
    await fixture.whenStable();
  });

  it('opens the picker and closes it once a day is chosen', async () => {
    const picked = vi.fn();
    fixture.componentInstance.picked.subscribe(picked);
    expect(button().getAttribute('aria-label')).toBe('Pick a date: Born');
    await click(button());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    fixture.componentInstance['reposition']();
    await click(overlay('[data-testid="date-calendar-value-20"]')!);
    expect(picked.mock.calls[0][0].point.units).toEqual(['1990', '5', '20']);
    expect(panel()).toBeNull();
  });

  it('closes on a click outside', async () => {
    await click(button());
    expect(panel()).not.toBeNull();
    await click(overlay('.cdk-overlay-backdrop')!);
    expect(panel()).toBeNull();
  });

  it('closes on Escape', async () => {
    await click(button());
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        keyCode: 27,
        bubbles: true,
      })
    );
    await fixture.whenStable();
    expect(panel()).toBeNull();
  });
});
