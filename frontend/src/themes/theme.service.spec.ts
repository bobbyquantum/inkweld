import {
  DOCUMENT,
  provideZonelessChangeDetection,
  RendererFactory2,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatIconRegistry } from '@angular/material/icon';
import { DomSanitizer } from '@angular/platform-browser';
import { type Mock, vi } from 'vitest';

import { translocoTestProvider } from '../testing/transloco-test-provider';
import { type ThemeOption, ThemeService } from './theme.service';

describe('ThemeService', () => {
  let service: ThemeService;
  let document: Document;
  let matIconRegistry: MatIconRegistry;
  let domSanitizer: DomSanitizer;
  let getItemSpy: any;
  let setItemSpy: any;
  let addClassSpy: Mock;
  let removeClassSpy: Mock;
  let mediaQueryList: MediaQueryList;
  let addEventListenerSpy: Mock;
  let removeEventListenerSpy: Mock;

  beforeEach(() => {
    addClassSpy = vi.fn();
    removeClassSpy = vi.fn();
    addEventListenerSpy = vi.fn();
    removeEventListenerSpy = vi.fn();

    mediaQueryList = {
      matches: true,
      media: '(prefers-color-scheme: dark)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: addEventListenerSpy,
      removeEventListener: removeEventListenerSpy,
      dispatchEvent: vi.fn(),
    };

    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation(() => mediaQueryList),
    });

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: RendererFactory2,
          useValue: {
            createRenderer: vi.fn(() => ({
              addClass: addClassSpy,
              removeClass: removeClassSpy,
            })),
          },
        },
        {
          provide: DOCUMENT,
          useValue: {
            body: {
              classList: {
                add: vi.fn(),
                remove: vi.fn(),
              },
            },
          },
        },
        {
          provide: MatIconRegistry,
          useValue: {
            addSvgIconLiteral: vi.fn(),
          },
        },
        {
          provide: DomSanitizer,
          useValue: {
            bypassSecurityTrustHtml: vi.fn(),
          },
        },
      ],
    });

    service = TestBed.inject(ThemeService);
    document = TestBed.inject(DOCUMENT);
    matIconRegistry = TestBed.inject(MatIconRegistry);
    domSanitizer = TestBed.inject(DomSanitizer);

    // Spy on global localStorage methods
    getItemSpy = vi.spyOn(localStorage, 'getItem');
    setItemSpy = vi.spyOn(localStorage, 'setItem');
  });

  it('should initialize with system theme by default', () => {
    service.initTheme();
    expect(getItemSpy).toHaveBeenCalledWith('user-theme');
    expect(addClassSpy).toHaveBeenCalledWith(document.body, 'dark-theme');
  });

  it('should follow the system when the browser blocks its storage', () => {
    getItemSpy.mockImplementation(() => {
      throw new DOMException('Access is denied', 'SecurityError');
    });
    service.initTheme();
    expect(addClassSpy).toHaveBeenCalledWith(document.body, 'dark-theme');
    getItemSpy.mockRestore();
  });

  it('should update theme and persist in localStorage', () => {
    service.update('dark-theme');
    expect(setItemSpy).toHaveBeenCalledWith('user-theme', 'dark-theme');
    expect(addClassSpy).toHaveBeenCalledWith(document.body, 'dark-theme');
  });

  it('should detect system dark mode', () => {
    expect(service.isDarkMode()).toBe(true);
  });

  it('should register custom icons on initialization', () => {
    service.initTheme();
    expect(matIconRegistry.addSvgIconLiteral).toHaveBeenCalledTimes(6);
    expect(domSanitizer.bypassSecurityTrustHtml).toHaveBeenCalled();
  });

  it('should clean up event listeners on destroy', () => {
    const [event, listener] = addEventListenerSpy.mock.calls[0];
    service.ngOnDestroy();
    // The same function: removing a different one leaves the listener on.
    expect(removeEventListenerSpy).toHaveBeenCalledWith(event, listener);
  });

  it('should handle theme switching between light and dark', () => {
    service.update('light-theme');
    expect(addClassSpy).toHaveBeenCalledWith(document.body, 'light-theme');
    expect(removeClassSpy).toHaveBeenCalledWith(document.body, 'dark-theme');

    service.update('dark-theme');
    expect(addClassSpy).toHaveBeenCalledWith(document.body, 'dark-theme');
    expect(removeClassSpy).toHaveBeenCalledWith(document.body, 'light-theme');
  });

  it('should handle system theme preference', () => {
    service.update('system');
    expect(setItemSpy).toHaveBeenCalledWith('user-theme', 'system');
    expect(addClassSpy).toHaveBeenCalledWith(
      document.body,
      expect.stringMatching(/(light|dark)-theme/)
    );
  });

  it('should update body class when system theme changes and theme is system', () => {
    service.update('system');
    addClassSpy.mockClear();

    const [event, listener] = addEventListenerSpy.mock.calls[0];
    expect(event).toBe('change');
    const seen: ThemeOption[] = [];
    const subscription = service.getCurrentTheme().subscribe(t => seen.push(t));
    listener();
    subscription.unsubscribe();

    expect(addClassSpy).toHaveBeenCalledWith(document.body, 'dark-theme');
    // Canvas drawings have to hear about it too
    expect(seen).toEqual(['system', 'system']);
  });

  it('should NOT update body class when system theme changes but theme is dark-theme', () => {
    // Set to explicit dark theme, not system
    service.update('dark-theme');

    // Clear the mock call history
    addClassSpy.mockClear();

    const [event, listener] = addEventListenerSpy.mock.calls[0];
    expect(event).toBe('change');
    listener();

    // Explicit dark-theme should remain dark regardless of system theme change
    expect(service.isDarkMode()).toBe(true);
    expect(addClassSpy).not.toHaveBeenCalled();
  });

  it('should follow a theme that another tab chose', () => {
    service.update('light-theme');
    addClassSpy.mockClear();
    const seen: ThemeOption[] = [];
    const subscription = service.getCurrentTheme().subscribe(t => seen.push(t));

    localStorage.setItem('user-theme', 'dark-theme');
    globalThis.dispatchEvent(new StorageEvent('storage', { key: 'other' }));
    expect(addClassSpy).not.toHaveBeenCalled();
    globalThis.dispatchEvent(
      new StorageEvent('storage', { key: 'user-theme' })
    );
    subscription.unsubscribe();

    expect(seen).toEqual(['light-theme', 'dark-theme']);
    expect(addClassSpy).toHaveBeenCalledWith(document.body, 'dark-theme');
  });

  it('should not follow other tabs once it is gone', () => {
    service.ngOnDestroy();
    addClassSpy.mockClear();
    globalThis.dispatchEvent(
      new StorageEvent('storage', { key: 'user-theme' })
    );
    expect(addClassSpy).not.toHaveBeenCalled();
  });

  it('should return false for isDarkMode when theme is light-theme', () => {
    service.update('light-theme');
    expect(service.isDarkMode()).toBe(false);
  });

  it('should return current theme as observable', () => {
    service.update('dark-theme');

    let receivedTheme: ThemeOption | undefined;
    const subscription = service.getCurrentTheme().subscribe(theme => {
      receivedTheme = theme;
    });

    expect(receivedTheme).toBe('dark-theme');
    subscription.unsubscribe();
  });
});
