import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DocumentSyncState } from '@models/document-sync-state';
import { LoggerService } from '@services/core/logger.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { BackgroundSyncService } from '@services/local/background-sync.service';
import { ProjectSyncService } from '@services/local/project-sync.service';
import { LiveDocumentRegistryService } from '@services/project/live-document-registry.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { BehaviorSubject, Subject, type Subscription } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DocumentSyncStateService } from './document-sync-state.service';
import {
  type RefusedDocument,
  type SendOutcome,
} from './project-upload.service';
import { UnsentEditsService } from './unsent-edits.service';

const START = '2026-12-26T10:00:00.000Z';

describe('UnsentEditsService', () => {
  const syncState = {
    noteEdit: vi.fn(),
    delete: vi.fn<DocumentSyncStateService['delete']>(),
  };
  const projectSync = { setContentPending: vi.fn() };
  const backgroundSync = {
    sendChanges: vi.fn<BackgroundSyncService['sendChanges']>(),
  };
  const deleteDocumentDatabases =
    vi.fn<StorageContextService['deleteDocumentDatabases']>();
  let service: UnsentEditsService;
  const logger = { warn: vi.fn() };
  let chapterEdit$: Subject<string>;
  let entryEdit$: Subject<string>;
  let treeEdit$: Subject<void>;
  let connection$: BehaviorSubject<DocumentSyncState>;
  let following: Subscription;

  const answerWith = (refused: RefusedDocument[], unknown: string[] = []) =>
    backgroundSync.sendChanges.mockResolvedValue({ refused, unknown });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: new Date(START) });
    syncState.noteEdit.mockResolvedValue(undefined);
    projectSync.setContentPending.mockResolvedValue(undefined);
    answerWith([]);
    syncState.delete.mockResolvedValue();
    deleteDocumentDatabases.mockResolvedValue();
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
        {
          provide: StorageContextService,
          useValue: { deleteDocumentDatabases },
        },
        { provide: LoggerService, useValue: logger },
      ],
    });
    service = TestBed.inject(UnsentEditsService);
    following = service.follow('ada/road', {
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

  describe('what the server refuses', () => {
    const one = { documentId: 'ada:road:one', name: 'Chapter One' };
    const hero = { documentId: 'worldbuilding:ada:road:hero', name: 'Mira' };
    const connect = async () => {
      connection$.next(DocumentSyncState.Synced);
      await vi.advanceTimersByTimeAsync(5_000);
    };

    beforeEach(() => answerWith([one, hero]));

    it('is known once the project has been compared', async () => {
      expect(service.refused()).toEqual([]);
      await connect();

      expect(service.refused()).toEqual([one, hero]);
      expect(service.isRefused('ada:road:one')).toBe(true);
      expect(service.isRefused('ada:road:two')).toBe(false);
    });

    it('stays as it was when that could not be found out', async () => {
      await connect();
      backgroundSync.sendChanges.mockResolvedValue(null);
      await connect();
      expect(service.refused()).toEqual([one, hero]);

      // Their role was changed back, and everything has arrived
      answerWith([]);
      await connect();
      expect(service.refused()).toEqual([]);
    });

    it('stays for what could not be compared this time', async () => {
      await connect();
      answerWith([], [hero.documentId]);
      await connect();
      expect(service.refused()).toEqual([hero]);

      answerWith([one], [hero.documentId]);
      await connect();
      expect(service.refused()).toEqual([one, hero]);
    });

    it('is forgotten with the project', async () => {
      await connect();
      following.unsubscribe();
      expect(service.refused()).toEqual([]);
    });

    it('does not turn up after the project was left', async () => {
      let answer!: (outcome: SendOutcome) => void;
      backgroundSync.sendChanges.mockReturnValue(
        new Promise(resolve => (answer = resolve))
      );
      await connect();
      following.unsubscribe();
      answer({ refused: [one], unknown: [] });
      await vi.advanceTimersByTimeAsync(0);

      expect(service.refused()).toEqual([]);
    });

    it('can be replaced by what the server has', async () => {
      await connect();

      await expect(service.discardRefused([one, hero])).resolves.toBe(true);

      const documentIds = [one.documentId, hero.documentId];
      expect(deleteDocumentDatabases.mock.calls.flat(2)).toEqual(documentIds);
      expect(syncState.delete.mock.calls.flat()).toEqual(documentIds);
      // Something else may not have been sent either
      expect(projectSync.setContentPending).not.toHaveBeenCalled();
    });

    it('is discarded only as far as it was named and is still refused', async () => {
      answerWith([hero]);
      await connect();
      await expect(service.discardRefused([one])).resolves.toBe(false);
      expect(deleteDocumentDatabases).not.toHaveBeenCalled();
    });

    it('is found again when the browser keeps a copy', async () => {
      await connect();
      deleteDocumentDatabases.mockRejectedValueOnce(new Error('No'));

      await expect(service.discardRefused([one, hero])).resolves.toBe(true);

      expect(syncState.delete.mock.calls).toEqual([[hero.documentId]]);
      expect(logger.warn).toHaveBeenCalledOnce();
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
