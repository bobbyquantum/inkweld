import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { TimelineTrackColorDialogComponent } from './timeline-track-color-dialog.component';

describe('TimelineTrackColorDialogComponent', () => {
  const ref = { close: vi.fn() };
  let host: HTMLElement;
  let fixture: ComponentFixture<TimelineTrackColorDialogComponent>;

  const press = (testId: string) =>
    host.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!.click();

  beforeEach(async () => {
    ref.close.mockReset();
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), TimelineTrackColorDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatDialogRef, useValue: ref },
        {
          provide: MAT_DIALOG_DATA,
          useValue: { name: 'Politics', color: '#123456' },
        },
      ],
    });
    fixture = TestBed.createComponent(TimelineTrackColorDialogComponent);
    host = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
  });

  it('closes with the chosen colour', async () => {
    expect(host.textContent).toContain('Politics');
    press('timeline-color-6');
    await fixture.whenStable();
    press('track-color-save');
    expect(ref.close).toHaveBeenCalledWith(
      expect.stringContaining('--timeline-color-6')
    );
  });

  it('closes without a colour when cancelled', async () => {
    press('timeline-color-6');
    await fixture.whenStable();
    press('track-color-cancel');
    expect(ref.close.mock.calls[0][0]).toBeFalsy();
  });
});
