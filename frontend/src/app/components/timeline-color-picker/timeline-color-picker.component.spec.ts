import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { TimelineColorPickerComponent } from './timeline-color-picker.component';

function create(inputs: Record<string, unknown> = {}) {
  TestBed.configureTestingModule({
    imports: [translocoTestProvider(), TimelineColorPickerComponent],
  });
  const fixture = TestBed.createComponent(TimelineColorPickerComponent);
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  const changed = vi.fn();
  fixture.componentInstance.valueChange.subscribe(changed);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const find = (id: string) =>
    host.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
  return { fixture, host, find, changed };
}

describe('TimelineColorPickerComponent', () => {
  it('marks the chosen swatch, stored with or without its fallback', () => {
    const { find, fixture } = create({ value: 'var(--timeline-color-3)' });
    const pressed = (id: string) => find(id)?.getAttribute('aria-pressed');
    expect(pressed('timeline-color-3')).toBe('true');
    expect(pressed('timeline-color-1')).toBe('false');
    fixture.componentRef.setInput('value', 'var(--timeline-color-1, #123456)');
    fixture.detectChanges();
    expect(pressed('timeline-color-1')).toBe('true');
  });

  it('emits the swatch that is clicked', () => {
    const { find, changed } = create();
    find('timeline-color-8')?.click();
    expect(changed).toHaveBeenCalledWith(
      expect.stringContaining('--timeline-color-8')
    );
  });

  it('offers the inherited colour only when there is one', () => {
    expect(create().find('timeline-color-inherited')).toBeNull();
    TestBed.resetTestingModule();
    const { find, changed } = create({
      inherited: '#ff0000',
      value: '#00ff00',
    });
    find('timeline-color-inherited')?.click();
    expect(changed).toHaveBeenCalledWith('');
  });

  it('opens the full picker for a custom colour or on request', () => {
    const { host, find, fixture } = create({ value: '#00ff00' });
    expect(host.querySelector('app-color-picker')).toBeTruthy();
    find('timeline-color-custom')?.click();
    fixture.detectChanges();
    expect(host.querySelector('app-color-picker')).toBeNull();
  });

  it('can be disabled', () => {
    const { host, find, changed } = create({
      value: '#00ff00',
      disabled: true,
    });
    expect(host.querySelector('app-color-picker')).toBeNull();
    find('timeline-color-1')?.click();
    expect(changed).not.toHaveBeenCalled();
  });
});
