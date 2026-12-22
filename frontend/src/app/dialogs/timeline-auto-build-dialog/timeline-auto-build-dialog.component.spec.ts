import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { TimelineAutoBuildDialogComponent } from './timeline-auto-build-dialog.component';
import { type AutoBuildCandidate } from './timeline-auto-build-dialog.models';

const candidate = (
  elementId: string,
  alreadyOnTimeline: boolean
): AutoBuildCandidate => ({
  elementId,
  elementName: `Element ${elementId}`,
  fieldKey: 'born',
  fieldLabel: 'Born',
  rawValue: '12',
  timePoint: { systemId: 's', units: ['12'] },
  alreadyOnTimeline,
});

function create(candidates: AutoBuildCandidate[]) {
  const close = vi.fn();
  TestBed.configureTestingModule({
    imports: [translocoTestProvider(), TimelineAutoBuildDialogComponent],
    providers: [
      {
        provide: MAT_DIALOG_DATA,
        useValue: { candidates, systemName: 'Years' },
      },
      { provide: MatDialogRef, useValue: { close } },
    ],
  });
  const fixture = TestBed.createComponent(TimelineAutoBuildDialogComponent);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const find = (id: string) =>
    host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const click = (id: string) => {
    const element = find(id);
    (element?.querySelector('input') ?? element)?.click();
    fixture.detectChanges();
  };
  return { close, find, click };
}

describe('TimelineAutoBuildDialogComponent', () => {
  const fresh = candidate('new', false);
  const existing = candidate('old', true);

  it('keeps what is on the timeline already unless it is unticked', () => {
    const { close, click } = create([fresh, existing]);
    click('auto-build-confirm');
    expect(close).toHaveBeenLastCalledWith({
      kind: 'build',
      selected: [fresh, existing],
    });
    click('auto-build-candidate-old-born');
    click('auto-build-confirm');
    expect(close).toHaveBeenLastCalledWith({
      kind: 'build',
      selected: [fresh],
    });
    click('auto-build-candidate-old-born');
    click('auto-build-confirm');
    expect(close).toHaveBeenLastCalledWith({
      kind: 'build',
      selected: [fresh, existing],
    });
  });

  it('ticks and unticks everything', () => {
    const { close, click, find } = create([fresh, existing]);
    click('auto-build-select-none');
    expect(find('auto-build-confirm')?.textContent).toContain('0');
    click('auto-build-confirm');
    expect(close).toHaveBeenLastCalledWith({ kind: 'build', selected: [] });
    click('auto-build-select-all');
    expect(find('auto-build-confirm')?.textContent).toContain('2');
    click('auto-build-cancel');
    expect(close).toHaveBeenLastCalledWith();
  });

  it('says so when no element has a date', () => {
    const { find } = create([]);
    expect(find('auto-build-empty')).toBeTruthy();
    expect((find('auto-build-confirm') as HTMLButtonElement).disabled).toBe(
      true
    );
  });
});
