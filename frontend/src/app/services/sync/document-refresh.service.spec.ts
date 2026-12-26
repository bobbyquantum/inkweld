import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { type DeepMockProxy, mockDeep } from 'vitest-mock-extended';

import { DocumentSyncState } from '../../models/document-sync-state';
import { LoggerService } from '../core/logger.service';
import { PublicProjectContextService } from '../core/public-project-context.service';
import { DocumentService } from '../project/document.service';
import { ProjectStateService } from '../project/project-state.service';
import { DocumentRefreshService } from './document-refresh.service';
import {
  type DocumentSyncPlan,
  DocumentSyncPlannerService,
} from './document-sync-planner.service';

describe('DocumentRefreshService', () => {
  let service: DocumentRefreshService;
  let documents: DeepMockProxy<DocumentService>;
  let planner: DeepMockProxy<DocumentSyncPlannerService>;
  let projectState: DeepMockProxy<ProjectStateService>;
  let publicContext: DeepMockProxy<PublicProjectContextService>;

  const id = (name: string) => `ada:novel:${name}`;
  const ids = (...names: string[]) => names.map(id);
  const chapters = ids('c1', 'c2', 'c3', 'c4', 'c5');

  /** Whether the server lists what it has, and what it does when asked. */
  function server(
    lists: boolean,
    give: (documentId: string) => Promise<string | null>
  ): void {
    planner.plan.mockImplementation((_username, _slug, toSync) =>
      Promise.resolve({
        toSync,
        skipped: [],
        before: lists ? new Map() : null,
        plannedAt: '2026-09-07T00:00:00.000Z',
      })
    );
    documents.syncDocumentToServer.mockImplementation(give);
  }
  const gives = (documentId: string) =>
    Promise.resolve(`digest of ${documentId}`);
  const fails = () => Promise.reject(new Error('Sync timeout'));

  const refresh = async (...names: string[]) => {
    const { reached, documents: refreshed } = await service.refresh(
      'ada',
      'novel',
      ids(...names)
    );
    return {
      reached,
      states: names.map(name => refreshed.get(id(name))?.state),
    };
  };

  beforeEach(() => {
    documents = mockDeep<DocumentService>();
    documents.getConnectedDocumentIds.mockReturnValue([]);
    documents.hasLocalContent.mockResolvedValue(true);
    planner = mockDeep<DocumentSyncPlannerService>();
    projectState = mockDeep<ProjectStateService>();
    projectState.getSyncState.mockReturnValue(DocumentSyncState.Synced);
    projectState.isLocallyCreatedElement.mockReturnValue(false);
    publicContext = mockDeep<PublicProjectContextService>();
    publicContext.active.mockReturnValue(false);
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: LoggerService, useValue: mockDeep<LoggerService>() },
        { provide: DocumentService, useValue: documents },
        { provide: DocumentSyncPlannerService, useValue: planner },
        { provide: ProjectStateService, useValue: projectState },
        { provide: PublicProjectContextService, useValue: publicContext },
      ],
    });
    service = TestBed.inject(DocumentRefreshService);
    server(true, gives);
  });

  it('fetches what changed, and nothing that is open or unchanged', async () => {
    documents.getConnectedDocumentIds.mockReturnValue([id('open')]);
    const plan: DocumentSyncPlan = {
      toSync: [id('changed')],
      skipped: [id('unchanged')],
      before: new Map(),
      plannedAt: '2026-09-07T00:00:00.000Z',
    };
    planner.plan.mockResolvedValue(plan);

    expect(await refresh('open', 'unchanged', 'changed')).toEqual({
      reached: true,
      states: ['current', 'current', 'current'],
    });

    expect(planner.plan).toHaveBeenCalledWith(
      'ada',
      'novel',
      ids('unchanged', 'changed')
    );
    expect(documents.syncDocumentToServer.mock.calls).toEqual([
      [id('changed')],
    ]);
    expect(planner.record).toHaveBeenCalledWith(
      'ada',
      'novel',
      plan,
      new Map([[id('changed'), `digest of ${id('changed')}`]])
    );
  });

  it('leaves a public project alone, which is read from the server anyway', async () => {
    publicContext.active.mockReturnValue(true);
    server(false, () => Promise.resolve(null));

    expect(await refresh('c1', 'c2')).toEqual({
      reached: true,
      states: ['current', 'current'],
    });

    expect(documents.syncDocumentToServer).not.toHaveBeenCalled();
  });

  it('tells a chapter it could not fetch from one that is not here at all', async () => {
    server(true, documentId =>
      documentId === id('c2') || documentId === id('c3') ? fails() : gives('')
    );
    documents.hasLocalContent.mockImplementation(documentId =>
      Promise.resolve(documentId !== id('c3'))
    );

    const { reached, documents: refreshed } = await service.refresh(
      'ada',
      'novel',
      chapters
    );

    expect(reached).toBe(true);
    expect([...refreshed]).toEqual([
      [id('c1'), { state: 'current' }],
      [id('c2'), { state: 'stored', error: 'Sync timeout' }],
      [id('c3'), { state: 'missing', error: 'Sync timeout' }],
      [id('c4'), { state: 'current' }],
      [id('c5'), { state: 'current' }],
    ]);
  });

  it('misses nothing of a chapter that was just made here', async () => {
    server(true, fails);
    documents.hasLocalContent.mockResolvedValue(false);
    projectState.isLocallyCreatedElement.mockImplementation(
      elementId => elementId === 'new'
    );

    expect((await refresh('new', 'elsewhere')).states).toEqual([
      'stored',
      'missing',
    ]);
  });

  it('counts a chapter that cannot be looked up as missing', async () => {
    server(true, () => Promise.resolve(null));
    documents.hasLocalContent.mockRejectedValue(new Error('storage failed'));

    expect((await refresh('c1')).states).toEqual(['missing']);
  });

  it('asks no further when the server gave none of the first chapters', async () => {
    server(false, fails);

    expect(await refresh('c1', 'c2', 'c3', 'c4', 'c5')).toEqual({
      reached: false,
      states: ['stored', 'stored', 'stored', 'stored', 'stored'],
    });

    expect(documents.syncDocumentToServer).toHaveBeenCalledTimes(3);
  });

  it('asks for no chapter when neither the list nor the project gets through', async () => {
    server(false, gives);
    projectState.getSyncState.mockReturnValue(DocumentSyncState.Local);

    expect(await refresh('c1', 'c2')).toEqual({
      reached: false,
      states: ['stored', 'stored'],
    });

    expect(documents.syncDocumentToServer).not.toHaveBeenCalled();
  });

  it('asks an older server that has no list', async () => {
    server(false, gives);

    expect(await refresh('c1', 'c2')).toEqual({
      reached: true,
      states: ['current', 'current'],
    });
  });

  it('reports its progress, and stops when it is cancelled', async () => {
    const progress: unknown[] = [];
    let isCancelled = false;

    const { documents: refreshed } = await service.refresh(
      'ada',
      'novel',
      chapters,
      {
        isCancelled: () => isCancelled,
        onProgress: (done, next) => {
          progress.push([done, next]);
          isCancelled = done === 3;
        },
      }
    );

    expect(progress).toEqual([
      [0, id('c1')],
      [3, id('c4')],
    ]);
    expect([...refreshed.keys()]).toEqual(ids('c1', 'c2', 'c3'));
  });
});
