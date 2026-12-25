import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { ThemeService } from '../../../themes/theme.service';
import {
  checkProtocolMarker,
  PROTOCOL_MARKER_KEY,
} from '../../services/core/protocol-marker';
import { OutdatedWindowComponent } from './outdated-window.component';

describe('OutdatedWindowComponent', () => {
  let fixture: ComponentFixture<OutdatedWindowComponent>;
  let reload: ReturnType<typeof vi.fn>;
  const showModal = vi.fn();
  const originalShowModal = HTMLDialogElement.prototype.showModal;

  const byTestId = (id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      `[data-testid="${id}"]`
    );

  beforeEach(async () => {
    showModal.mockClear();
    HTMLDialogElement.prototype.showModal = showModal;
    reload = vi.fn();
    vi.stubGlobal('location', { ...globalThis.location, reload });
    TestBed.configureTestingModule({
      imports: [OutdatedWindowComponent, translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ThemeService, useValue: { initTheme: vi.fn() } },
      ],
    });
    fixture = TestBed.createComponent(OutdatedWindowComponent);
    await fixture.whenStable();
  });

  afterEach(() => {
    HTMLDialogElement.prototype.showModal = originalShowModal;
    vi.unstubAllGlobals();
    localStorage.removeItem(PROTOCOL_MARKER_KEY);
  });

  it('opens over everything and only offers a reload', () => {
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(byTestId('outdated-window-help')).toBeNull();

    byTestId('outdated-window-reload')!.click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('waits for the last edits before it can reload', async () => {
    fixture.componentRef.setInput('saving', true);
    await fixture.whenStable();
    byTestId('outdated-window-reload')!.click();
    expect(reload).not.toHaveBeenCalled();

    fixture.componentRef.setInput('saving', false);
    await fixture.whenStable();
    byTestId('outdated-window-reload')!.click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('puts the focus on the title, not on a button', () => {
    expect(fixture.nativeElement.querySelector('[autofocus]').tagName).toBe(
      'H1'
    );
  });

  it('can not be closed', () => {
    const dialog = byTestId('outdated-window')!;
    const cancel = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);

    dialog.dispatchEvent(new Event('close'));
    expect(showModal).toHaveBeenCalledTimes(2);
  });

  it('lets the user go on with an older installation after a reload', async () => {
    localStorage.setItem(PROTOCOL_MARKER_KEY, '99');
    fixture.componentRef.setInput('reloaded', true);
    await fixture.whenStable();

    byTestId('outdated-window-use-older')!.click();
    expect(checkProtocolMarker()).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
