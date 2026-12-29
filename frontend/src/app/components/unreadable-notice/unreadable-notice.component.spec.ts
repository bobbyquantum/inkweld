import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SetupService } from '@services/core/setup.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { UnreadableNoticeComponent } from './unreadable-notice.component';

describe('UnreadableNoticeComponent', () => {
  const getMode = vi.fn<SetupService['getMode']>();

  function show(what: 'project' | 'document' | 'entry'): HTMLElement {
    const fixture = TestBed.createComponent(UnreadableNoticeComponent);
    fixture.componentRef.setInput('what', what);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    getMode.mockReturnValue('local');
    TestBed.configureTestingModule({
      imports: [UnreadableNoticeComponent, translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: SetupService, useValue: { getMode } },
      ],
    });
  });

  it.each(['project', 'document', 'entry'] as const)(
    'names what cannot be opened (%s)',
    what => {
      const notice = show(what).querySelector(
        `[data-testid="unreadable-${what}"]`
      );
      expect(notice?.querySelector('h2')?.textContent).toBe(
        `This browser can't open this ${what} right now`
      );
      expect(notice?.textContent).not.toContain('server');
    }
  );

  it('names the server where there is one', () => {
    getMode.mockReturnValue('server');
    expect(show('project').textContent).toContain('connected to the server');
  });

  it('loads the page to try again', () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload });
    show('document').querySelector('button')?.click();
    expect(reload).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
});
