import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { ThemeService } from '../../../themes/theme.service';
import { StorageBlockedComponent } from './storage-blocked.component';

describe('StorageBlockedComponent', () => {
  let fixture: ComponentFixture<StorageBlockedComponent>;
  const reload = vi.fn();
  const initTheme = vi.fn();

  const byTestId = (id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      `[data-testid="${id}"]`
    )!;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.stubGlobal('location', { origin: 'https://ink.example', reload });
    TestBed.configureTestingModule({
      imports: [StorageBlockedComponent, translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ThemeService, useValue: { initTheme } },
      ],
    });
    fixture = TestBed.createComponent(StorageBlockedComponent);
    await fixture.whenStable();
  });

  afterEach(() => vi.unstubAllGlobals());

  it('says what the browser refuses and which address to allow', () => {
    const text = byTestId('storage-blocked').textContent;
    expect(text).toContain("Inkweld can't store anything in this browser");
    expect(text).toContain('https://ink.example');
    expect(initTheme).toHaveBeenCalledTimes(1);
  });

  it('links to the place of the setting in each browser', () => {
    expect(byTestId('storage-blocked-guide').getAttribute('href')).toBe(
      'https://inkweld.org/user-guide/organizing/local-first-design#when-the-browser-blocks-storage'
    );
  });

  it('loads the page again', () => {
    byTestId('storage-blocked-reload').click();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
