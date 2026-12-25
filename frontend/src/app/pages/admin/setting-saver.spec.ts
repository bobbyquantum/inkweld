import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { injectSettingSaver, type SettingSaver } from './setting-saver';

const messages = {
  saved: 'admin.settings.settingSaved',
  failed: 'admin.settings.saveFailed',
};

describe('injectSettingSaver', () => {
  const isSaving = signal(false);
  const open = vi.fn();
  let saver: SettingSaver;

  beforeEach(() => {
    open.mockReset();
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatSnackBar, useValue: { open } },
      ],
    });
    saver = TestBed.runInInjectionContext(() => injectSettingSaver(isSaving));
  });

  it('marks the page as saving while the work runs', async () => {
    const revert = vi.fn();
    const saved = await saver.save(
      () => {
        expect(isSaving()).toBe(true);
        return Promise.resolve();
      },
      messages,
      revert
    );

    expect(saved).toBe(true);
    expect(isSaving()).toBe(false);
    expect(revert).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledExactlyOnceWith('Setting saved', 'Close', {
      duration: 2000,
    });
  });

  it('reverts and says so when the server refuses', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const revert = vi.fn();
    const saved = await saver.save(
      () => Promise.reject(new Error('refused')),
      messages,
      revert
    );

    expect(saved).toBe(false);
    expect(isSaving()).toBe(false);
    expect(revert).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledExactlyOnceWith(
      'Failed to save setting',
      'Close',
      { duration: 3000 }
    );
  });
});
