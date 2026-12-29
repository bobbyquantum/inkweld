import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { StorageContextService } from '@services/core/storage-context.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { ResetComponent } from './reset.component';

describe('ResetComponent', () => {
  let component: ResetComponent;
  let fixture: ComponentFixture<ResetComponent>;
  let router: Router;
  let originalIndexedDB: IDBFactory;

  beforeEach(async () => {
    // Save original indexedDB
    originalIndexedDB = globalThis.indexedDB;

    // Mock indexedDB.deleteDatabase
    const mockDeleteRequest = {
      onsuccess: null as ((evt: Event) => void) | null,
      onerror: null as ((evt: Event) => void) | null,
      onblocked: null as ((evt: Event) => void) | null,
    };

    const mockIndexedDB = {
      deleteDatabase: vi.fn(() => {
        // Schedule onsuccess callback
        setTimeout(() => {
          mockDeleteRequest.onsuccess?.({} as Event);
        }, 0);
        return mockDeleteRequest as unknown as IDBOpenDBRequest;
      }),
      databases: vi.fn().mockResolvedValue([]),
    };

    Object.defineProperty(globalThis, 'indexedDB', {
      value: mockIndexedDB,
      writable: true,
      configurable: true,
    });

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), ResetComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(ResetComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    // Restore original indexedDB
    Object.defineProperty(globalThis, 'indexedDB', {
      value: originalIndexedDB,
      writable: true,
      configurable: true,
    });
    vi.restoreAllMocks();
  });

  it('should display warning message', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain(
      'Are you sure you want to clear all stored data'
    );
  });

  it('should display list of data to be deleted', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('cached project covers');
    expect(compiled.textContent).toContain('offline project data');
    expect(compiled.textContent).toContain('session and login state');
  });

  it('should have clear data button', () => {
    const button = fixture.nativeElement.querySelector(
      '[data-testid="clear-data-button"]'
    );
    expect(button).toBeTruthy();
    expect(button.textContent).toContain('Proceed and Clear Data');
  });

  it('lets the user leave without clearing anything', () => {
    const link = (
      fixture.nativeElement as HTMLElement
    ).querySelector<HTMLAnchorElement>('[data-testid="reset-cancel-link"]')!;
    const clear = vi.spyOn(component, 'clearAllData');
    const leave = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);

    expect(link.getAttribute('href')).toBe('/');
    link.click();

    expect(leave).toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(indexedDB.deleteDatabase).not.toHaveBeenCalled();
  });

  describe('clearAllData', () => {
    it('should set isClearing to true while clearing', async () => {
      expect(component.isClearing()).toBe(false);

      const clearPromise = component.clearAllData();
      expect(component.isClearing()).toBe(true);

      await clearPromise;
    });

    it('has the documents that are open not stored again', async () => {
      const removed = vi.fn();
      TestBed.inject(StorageContextService).databaseRemoval$.subscribe(removed);
      vi.mocked(indexedDB.databases).mockResolvedValue([
        { name: 'local:a:novel:elements', version: 1 },
      ]);

      await component.clearAllData();

      expect(removed).toHaveBeenCalledExactlyOnceWith({ prefix: '' });
      expect(removed).toHaveBeenCalledBefore(
        vi.mocked(indexedDB.deleteDatabase)
      );
    });

    it('should navigate to /setup after clearing', async () => {
      await component.clearAllData();
      expect(router.navigate).toHaveBeenCalledWith(['/setup']);
    });

    it('should show spinner while clearing', async () => {
      const clearPromise = component.clearAllData();
      fixture.detectChanges();

      const spinner = fixture.nativeElement.querySelector('mat-spinner');
      expect(spinner).toBeTruthy();

      await clearPromise;
    });

    it('should hide button while clearing', async () => {
      const clearPromise = component.clearAllData();
      fixture.detectChanges();

      const button = fixture.nativeElement.querySelector(
        '[data-testid="clear-data-button"]'
      );
      expect(button).toBeFalsy();

      await clearPromise;
    });

    it('should delete databases returned by indexedDB.databases()', async () => {
      // Mock databases() to return some databases
      const mockDeleteRequest = {
        onsuccess: null as ((evt: Event) => void) | null,
        onerror: null as ((evt: Event) => void) | null,
        onblocked: null as ((evt: Event) => void) | null,
      };

      const mockIndexedDB = {
        deleteDatabase: vi.fn(() => {
          setTimeout(() => {
            mockDeleteRequest.onsuccess?.({} as Event);
          }, 0);
          return mockDeleteRequest as unknown as IDBOpenDBRequest;
        }),
        databases: vi
          .fn()
          .mockResolvedValue([{ name: 'test-db' }, { name: 'another-db' }]),
      };

      Object.defineProperty(globalThis, 'indexedDB', {
        value: mockIndexedDB,
        writable: true,
        configurable: true,
      });

      await component.clearAllData();

      expect(mockIndexedDB.deleteDatabase).toHaveBeenCalledWith('test-db');
      expect(mockIndexedDB.deleteDatabase).toHaveBeenCalledWith('another-db');
    });

    it('should fall back to known databases when databases() throws', async () => {
      const mockDeleteRequest = {
        onsuccess: null as ((evt: Event) => void) | null,
        onerror: null as ((evt: Event) => void) | null,
        onblocked: null as ((evt: Event) => void) | null,
      };

      const mockIndexedDB = {
        deleteDatabase: vi.fn(() => {
          setTimeout(() => {
            mockDeleteRequest.onsuccess?.({} as Event);
          }, 0);
          return mockDeleteRequest as unknown as IDBOpenDBRequest;
        }),
        databases: vi.fn().mockRejectedValue(new Error('Not supported')),
      };

      Object.defineProperty(globalThis, 'indexedDB', {
        value: mockIndexedDB,
        writable: true,
        configurable: true,
      });

      await component.clearAllData();

      expect(mockIndexedDB.deleteDatabase).toHaveBeenCalledWith(
        'inkweld-media'
      );
      expect(mockIndexedDB.deleteDatabase).toHaveBeenCalledWith('inkweld-sync');
    });

    it('should clear cookies with existing cookies', async () => {
      // Mock document.cookie getter to return cookies
      const originalCookie = Object.getOwnPropertyDescriptor(
        Document.prototype,
        'cookie'
      );
      const cookieStore = 'session=abc123; token=xyz789';
      const written: string[] = [];

      Object.defineProperty(document, 'cookie', {
        get: () => cookieStore,
        set: (val: string) => {
          written.push(val);
        },
        configurable: true,
      });

      await component.clearAllData();

      // Restore original cookie descriptor
      if (originalCookie) {
        Object.defineProperty(document, 'cookie', originalCookie);
      }

      for (const name of ['session', 'token']) {
        expect(written).toContain(
          `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`
        );
      }
      expect(router.navigate).toHaveBeenCalledWith(['/setup']);
    });
  });
});
