import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { SetupService } from '@services/core/setup.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { DocumentStorageService } from '@services/local/document-storage.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { type RefusedDocument } from '@services/sync/project-upload.service';
import { UnsentEditsService } from '@services/sync/unsent-edits.service';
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
  const refused = signal<RefusedDocument[]>([]);
  const discardRefused = vi.fn<UnsentEditsService['discardRefused']>();
  const openConfirmationDialog =
    vi.fn<DialogGatewayService['openConfirmationDialog']>();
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
    refused.set([]);
    discardRefused.mockReset().mockResolvedValue(true);
    openConfirmationDialog.mockReset();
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
        { provide: UnsentEditsService, useValue: { refused, discardRefused } },
        { provide: DialogGatewayService, useValue: { openConfirmationDialog } },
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
    vi.unstubAllGlobals();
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

  describe('when the server refuses what was written here', () => {
    const reload = vi.fn();
    const answer = async (isDiscarded: boolean) => {
      openConfirmationDialog.mockResolvedValue(isDiscarded);
      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLElement>('[data-testid="not-saved-details"]')!
        .click();
      await vi.advanceTimersByTimeAsync(0);
    };

    beforeEach(() => {
      reload.mockReset();
      vi.stubGlobal('location', { reload });
      getMode.mockReturnValue('server');
      syncState.set(DocumentSyncState.Synced);
      refused.set([
        { documentId: 'alice:novel:one', name: 'Chapter One' },
        { documentId: 'worldbuilding:alice:novel:x', name: 'Mira' },
      ]);
    });

    it('says so as long as the server is there', () => {
      expect(textAfter(SETTLING_MS)).toContain('only on this device');

      // Nothing can be said without it, and nothing be fetched in its place
      syncState.set(DocumentSyncState.Local);
      expect(textAfter(SETTLING_MS)).toBeNull();
    });

    it('is less urgent than a browser that stores nothing', () => {
      isRefusing.set(true);
      expect(textAfter(SETTLING_MS)).toContain('only on this device');
      holdsUnsentText.set(true);
      expect(textAfter(SETTLING_MS)).toContain('free some disk space');
    });

    it('names the chapters, and leaves them alone', async () => {
      textAfter(SETTLING_MS);
      await answer(false);

      const [question] = openConfirmationDialog.mock.calls[0];
      expect(question.details).toEqual(['Chapter One', 'Mira']);
      expect(question.message).toContain('copy your text');
      expect(discardRefused).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    });

    it("takes the server's copies when they are to be discarded", async () => {
      let finish!: (isReloadNeeded: boolean) => void;
      discardRefused.mockReturnValue(
        new Promise(resolve => (finish = resolve))
      );
      textAfter(SETTLING_MS);
      await answer(true);

      expect(discardRefused).toHaveBeenCalledOnce();
      expect(reload).not.toHaveBeenCalled();
      finish(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(reload).toHaveBeenCalledOnce();
    });

    it('discards only what the window has named', async () => {
      const shown = refused();
      openConfirmationDialog.mockImplementation(() => {
        refused.update(before => [
          ...before,
          { documentId: 'alice:novel:two', name: 'Chapter Two' },
        ]);
        return Promise.resolve(true);
      });
      textAfter(SETTLING_MS);
      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLElement>('[data-testid="not-saved-details"]')!
        .click();
      await vi.advanceTimersByTimeAsync(0);

      expect(discardRefused).toHaveBeenCalledExactlyOnceWith(shown);
    });

    it('goes on with the page when nothing is refused any more', async () => {
      discardRefused.mockResolvedValue(false);
      textAfter(SETTLING_MS);
      await answer(true);

      expect(discardRefused).toHaveBeenCalledOnce();
      expect(reload).not.toHaveBeenCalled();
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
