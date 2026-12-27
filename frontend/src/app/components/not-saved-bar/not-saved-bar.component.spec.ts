import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { DocumentSyncState } from '../../models/document-sync-state';
import { NotSavedBarComponent, SETTLING_MS } from './not-saved-bar.component';

describe('NotSavedBarComponent', () => {
  const isRefusing = signal(false);
  const holdsUnsentText = signal(false);
  const removed = signal<string[]>([]);
  const openProjectKey = signal<string | null>('alice/novel');
  const syncState = signal(DocumentSyncState.Local);
  const getMode = vi.fn<SetupService['getMode']>();
  let fixture: ComponentFixture<NotSavedBarComponent>;

  /** Let some time go by, and read the bar. Null when there is none. */
  function textAfter(ms: number): string | null {
    TestBed.tick();
    vi.advanceTimersByTime(ms);
    TestBed.tick();
    const bar = fixture.nativeElement as HTMLElement;
    const text = bar.querySelector('[data-testid="not-saved-bar"]');
    // The page makes room for the bar by this class
    expect(bar.classList.contains('app-bar')).toBe(!!text);
    return text?.textContent ?? null;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    isRefusing.set(false);
    holdsUnsentText.set(false);
    removed.set([]);
    openProjectKey.set('alice/novel');
    syncState.set(DocumentSyncState.Local);
    getMode.mockReturnValue('local');
    TestBed.configureTestingModule({
      imports: [NotSavedBarComponent, translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        {
          provide: DocumentStorageService,
          useValue: {
            isRefusing,
            holdsUnsentText,
            isRemoved: (name: string) => removed().includes(name),
          },
        },
        {
          provide: ProjectStateService,
          useValue: { openProjectKey, getSyncState: syncState },
        },
        { provide: SetupService, useValue: { getMode } },
        {
          provide: StorageContextService,
          useValue: { prefixDocumentId: (id: string) => `local:${id}` },
        },
      ],
    });
    fixture = TestBed.createComponent(NotSavedBarComponent);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('says nothing of a refusal that is over with the next try', () => {
    isRefusing.set(true);
    expect(textAfter(SETTLING_MS - 1)).toBeNull();
    isRefusing.set(false);
    expect(textAfter(SETTLING_MS)).toBeNull();
  });

  it('says that the browser does not save, until it does', () => {
    isRefusing.set(true);
    expect(textAfter(SETTLING_MS)).toContain('free some disk space');
    const help = (fixture.nativeElement as HTMLElement).querySelector('a');
    expect(help?.href).toContain('#when-the-browser-doesnt-save');

    isRefusing.set(false);
    expect(textAfter(SETTLING_MS)).toBeNull();
  });

  it('says so in a Cloud Sync profile as well', () => {
    getMode.mockReturnValue('cloud');
    isRefusing.set(true);
    expect(textAfter(SETTLING_MS)).toContain('free some disk space');
  });

  describe('with a server', () => {
    beforeEach(() => getMode.mockReturnValue('server'));

    it('says nothing while the server has the text', () => {
      syncState.set(DocumentSyncState.Synced);
      isRefusing.set(true);
      expect(textAfter(SETTLING_MS)).toBeNull();

      syncState.set(DocumentSyncState.Local);
      expect(textAfter(SETTLING_MS)).toContain('until you');
    });

    it('counts a closed chapter that the server never got', () => {
      syncState.set(DocumentSyncState.Synced);
      isRefusing.set(true);
      holdsUnsentText.set(true);
      expect(textAfter(SETTLING_MS)).toContain('free some disk space');
    });
  });

  describe('when another window removes the project', () => {
    beforeEach(() => removed.set(['local:alice:novel:elements']));

    it('says so, and leads to the bookshelf', () => {
      isRefusing.set(true);
      expect(textAfter(SETTLING_MS)).toContain('Another window');
      const link = (fixture.nativeElement as HTMLElement).querySelector('a');
      expect(link?.getAttribute('href')).toBe('/');
    });

    it('says nothing once the project is left', () => {
      openProjectKey.set(null);
      expect(textAfter(SETTLING_MS)).toBeNull();
    });
  });
});
