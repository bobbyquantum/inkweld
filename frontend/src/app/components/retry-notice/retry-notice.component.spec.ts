import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { RetryNoticeComponent } from './retry-notice.component';

describe('RetryNoticeComponent', () => {
  it('says what is missing and offers to try again', () => {
    TestBed.configureTestingModule({
      imports: [RetryNoticeComponent, translocoTestProvider()],
      providers: [provideZonelessChangeDetection()],
    });
    const fixture = TestBed.createComponent(RetryNoticeComponent);
    fixture.componentRef.setInput('message', 'Some may be missing.');
    const retried = vi.fn();
    fixture.componentInstance.retry.subscribe(retried);
    fixture.detectChanges();
    const notice = fixture.nativeElement as HTMLElement;

    expect(notice.querySelector('[role="status"]')?.textContent).toBe(
      'Some may be missing.'
    );
    notice.querySelector('button')?.click();
    expect(retried).toHaveBeenCalledOnce();
  });
});
