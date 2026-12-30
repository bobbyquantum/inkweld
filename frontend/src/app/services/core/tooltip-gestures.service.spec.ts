import { Platform } from '@angular/cdk/platform';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatTooltip } from '@angular/material/tooltip';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';

import { touchEvent } from '../../../testing/touch-event';
import { TooltipGesturesService } from './tooltip-gestures.service';

@Component({
  imports: [MatTooltip],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bar" matTooltip="The whole bar">
      <button matTooltip="Where the scene takes place">
        <span>Cliff Path</span>
      </button>
    </div>
    <p>The ferry left at two in the morning.</p>
  `,
})
class BarComponent {}

describe('TooltipGesturesService', () => {
  let fixture: ComponentFixture<BarComponent>;

  const page = () => fixture.nativeElement as HTMLElement;
  const name = () => page().querySelector('span')!;
  const tooltips = () =>
    Array.from(
      document.querySelectorAll('.mat-mdc-tooltip-panel'),
      ({ textContent }) => textContent.trim()
    );

  /** A finger lands on the name and stays there for a while. */
  async function touchFor(ms: number): Promise<void> {
    name().dispatchEvent(
      touchEvent('touchstart', [{ clientX: 60, clientY: 20 }])
    );
    await vi.advanceTimersByTimeAsync(ms);
  }

  const takeOver = (target: EventTarget) =>
    target.dispatchEvent(new Event('pointercancel', { bubbles: true }));

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [
        { provide: Platform, useValue: { ANDROID: true, isBrowser: true } },
      ],
    });
    TestBed.inject(TooltipGesturesService).start();
    fixture = TestBed.createComponent(BarComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('leaves the tooltips to a finger that rests', async () => {
    await touchFor(600);

    expect(tooltips()).toEqual([
      'Where the scene takes place',
      'The whole bar',
    ]);
  });

  it('opens none while the browser scrolls with the finger', async () => {
    await touchFor(300);
    takeOver(name());
    await vi.advanceTimersByTimeAsync(600);

    expect(tooltips()).toEqual([]);
  });

  it('keeps that from lists that listen to fingers themselves', () => {
    const cancelled = vi.fn();
    page().addEventListener('touchcancel', cancelled);

    takeOver(name());

    expect(cancelled).not.toHaveBeenCalled();
  });

  it('copes with a finger whose element is gone', () => {
    const failed = vi.fn();
    window.addEventListener('error', failed);
    onTestFinished(() => window.removeEventListener('error', failed));

    takeOver(document);

    expect(failed).not.toHaveBeenCalled();
  });

  it('stops with the app', async () => {
    await touchFor(300);
    TestBed.resetTestingModule();
    const button = document.createElement('button');
    button.className = 'mat-mdc-tooltip-trigger';
    document.body.append(button);
    onTestFinished(() => button.remove());
    const cancelled = vi.fn();
    button.addEventListener('touchcancel', cancelled);

    takeOver(button);

    expect(cancelled).not.toHaveBeenCalled();
  });
});
