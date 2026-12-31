import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DocumentSyncState } from '@models/document-sync-state';
import { LoggerService } from '@services/core/logger.service';
import { BackgroundSyncService } from '@services/local/background-sync.service';
import { ProjectSyncService } from '@services/local/project-sync.service';
import { LiveDocumentRegistryService } from '@services/project/live-document-registry.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { BehaviorSubject, Subject, type Subscription } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DocumentSyncStateService } from './document-sync-state.service';
import { UnsentEditsService } from './unsent-edits.service';

const START = '2026-12-26T10:00:00.000Z';

describe('UnsentEditsService', () => {
  const syncState = { noteEdit: vi.fn() };
  const projectSync = { setContentPending: vi.fn() };
  const backgroundSync = { sendChanges: vi.fn() };
  const logger = { warn: vi.fn() };
  let chapterEdit$: Subject<string>;
  let entryEdit$: Subject<string>;
  let treeEdit$: Subject<void>;
  let connection$: BehaviorSubject<DocumentSyncState>;
  let following: Subscription;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: new Date(START) });
    syncState.noteEdit.mockResolvedValue(undefined);
    projectSync.setContentPending.mockResolvedValue(undefined);
    backgroundSync.sendChanges.mockResolvedValue(undefined);
    chapterEdit$ = new Subject();
    entryEdit$ = new Subject();
    treeEdit$ = new Subject();
    connection$ = new BehaviorSubject<DocumentSyncState>(
      DocumentSyncState.Synced
    );

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: LiveDocumentRegistryService,
          useValue: { localEdit$: chapterEdit$ },
        },
        { provide: WorldbuildingService, useValue: { localEdit$: entryEdit$ } },
        { provide: DocumentSyncStateService, useValue: syncState },
        { provide: ProjectSyncService, useValue: projectSync },
        { provide: BackgroundSyncService, useValue: backgroundSync },
        { provide: LoggerService, useValue: logger },
      ],
    });
    following = TestBed.inject(UnsentEditsService).follow('ada/road', {
      syncState$: connection$,
      localEdit$: treeEdit$,
    });
  });

  afterEach(() => {
    following.unsubscribe();
    vi.useRealTimers();
  });

  describe('noting edits', () => {
    it('names chapters and entries as this device stores them', () => {
      chapterEdit$.next('ada:road:one');
      entryEdit$.next('ada:road:hero');

      expect(syncState.noteEdit.mock.calls).toEqual([
        ['ada:road:one', START],
        ['worldbuilding:ada:road:hero', START],
      ]);
    });

    it('happens at once, then every ten seconds with the time of the last edit', () => {
      chapterEdit$.next('ada:road:one');
      vi.advanceTimersByTime(3_000);
      chapterEdit$.next('ada:road:one');
      vi.advanceTimersByTime(1_000);
      chapterEdit$.next('ada:road:one');
      expect(syncState.noteEdit).toHaveBeenCalledOnce();

      vi.advanceTimersByTime(6_000);
      expect(syncState.noteEdit.mock.calls).toEqual([
        ['ada:road:one', START],
        ['ada:road:one', '2026-12-26T10:00:04.000Z'],
      ]);

      vi.advanceTimersByTime(60_000);
      expect(syncState.noteEdit).toHaveBeenCalledTimes(2);
    });

    it('goes on when a note cannot be stored', async () => {
      syncState.noteEdit.mockRejectedValueOnce(new Error('disk full'));

      chapterEdit$.next('ada:road:one');
      await vi.advanceTimersByTimeAsync(0);
      expect(logger.warn).toHaveBeenCalledOnce();

      chapterEdit$.next('ada:road:two');
      expect(syncState.noteEdit).toHaveBeenLastCalledWith(
        'ada:road:two',
        START
      );
    });
  });

  describe('marking the project as unfinished', () => {
    const edits = [
      ['a chapter', () => chapterEdit$.next('ada:road:one')],
      ['an entry', () => entryEdit$.next('ada:road:hero')],
      ['the tree', () => treeEdit$.next()],
    ] as const;

    it.each(edits)('happens when %s is edited offline', (_, edit) => {
      connection$.next(DocumentSyncState.Local);
      expect(projectSync.setContentPending).not.toHaveBeenCalled();

      edit();

      expect(projectSync.setContentPending).toHaveBeenCalledExactlyOnceWith(
        'ada/road',
        true
      );
    });

    it('happens when the server refuses the connection', () => {
      connection$.next(DocumentSyncState.Unavailable);
      treeEdit$.next();

      expect(projectSync.setContentPending).toHaveBeenCalledOnce();
    });

    it.each([DocumentSyncState.Synced, DocumentSyncState.Syncing])(
      'does not happen as long as the connection holds (%s)',
      state => {
        connection$.next(state);
        for (const [, edit] of edits) edit();
        vi.advanceTimersByTime(300_000);

        expect(syncState.noteEdit).toHaveBeenCalledTimes(2);
        expect(projectSync.setContentPending).not.toHaveBeenCalled();
      }
    );

    it('happens when the connection turns out to be broken after an edit', () => {
      treeEdit$.next();
      vi.advanceTimersByTime(20_000);
      chapterEdit$.next('ada:road:one');
      vi.advanceTimersByTime(35_000);
      expect(projectSync.setContentPending).not.toHaveBeenCalled();

      connection$.next(DocumentSyncState.Local);

      expect(projectSync.setContentPending).toHaveBeenCalledOnce();
    });

    it('does not happen when it breaks long after the last one', () => {
      chapterEdit$.next('ada:road:one');
      vi.advanceTimersByTime(46_000);

      connection$.next(DocumentSyncState.Local);

      expect(projectSync.setContentPending).not.toHaveBeenCalled();
    });

    it('happens every ten seconds while somebody writes', () => {
      connection$.next(DocumentSyncState.Local);
      for (let n = 0; n < 15; n++) {
        chapterEdit$.next('ada:road:one');
        vi.advanceTimersByTime(1_000);
      }

      expect(projectSync.setContentPending).toHaveBeenCalledTimes(2);
    });
  });

  describe('sending', () => {
    it('begins each time the project has been connected for a while', () => {
      vi.advanceTimersByTime(4_000);
      expect(backgroundSync.sendChanges).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1_000);
      expect(backgroundSync.sendChanges).toHaveBeenCalledExactlyOnceWith(
        'ada/road'
      );

      connection$.next(DocumentSyncState.Local);
      vi.advanceTimersByTime(60_000);
      expect(backgroundSync.sendChanges).toHaveBeenCalledOnce();

      connection$.next(DocumentSyncState.Synced);
      vi.advanceTimersByTime(5_000);
      expect(backgroundSync.sendChanges).toHaveBeenCalledTimes(2);
    });

    it('waits until a line that comes and goes stays', () => {
      for (let n = 0; n < 5; n++) {
        vi.advanceTimersByTime(2_000);
        connection$.next(DocumentSyncState.Syncing);
        connection$.next(DocumentSyncState.Synced);
      }
      expect(backgroundSync.sendChanges).not.toHaveBeenCalled();

      vi.advanceTimersByTime(5_000);
      expect(backgroundSync.sendChanges).toHaveBeenCalledOnce();
    });
  });

  it('ends with the subscription', () => {
    following.unsubscribe();
    connection$.next(DocumentSyncState.Local);
    chapterEdit$.next('ada:road:one');
    treeEdit$.next();
    vi.advanceTimersByTime(60_000);

    expect(syncState.noteEdit).not.toHaveBeenCalled();
    expect(projectSync.setContentPending).not.toHaveBeenCalled();
    expect(backgroundSync.sendChanges).not.toHaveBeenCalled();
  });
});
