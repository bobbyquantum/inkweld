import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LoggerService } from '@services/core/logger.service';
import { DocumentService } from '@services/project/document.service';
import { yjsStateDigest } from '@utils/yjs-state-digest';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';
import * as Y from 'yjs';

import {
  type DocumentSyncManifest,
  DocumentSyncManifestService,
} from './document-sync-manifest.service';
import {
  type DocumentSyncPlan,
  DocumentSyncPlannerService,
  type ServerProject,
} from './document-sync-planner.service';
import {
  type DocumentSyncRecord,
  DocumentSyncStateService,
} from './document-sync-state.service';

/** When a sync began that is noted later */
const BEGAN_AT = '2026-09-08T00:00:00.000Z';

describe('DocumentSyncPlannerService', () => {
  let service: DocumentSyncPlannerService;
  let manifestService: { getManifest: Mock };
  let syncState: { getMany: Mock; setMany: Mock };
  let documentService: { getLocalStateDigest: Mock };
  let logger: { info: Mock; warn: Mock; error: Mock; debug: Mock };

  const manifest = (
    entries: Array<[string, string | null]>
  ): DocumentSyncManifest => ({
    documents: entries.map(([documentId, revision]) => ({
      documentId,
      revision,
    })),
  });

  const record = (
    documentId: string,
    revision: string | null,
    digest: string
  ): DocumentSyncRecord => ({
    documentId,
    serverRevision: revision,
    stateDigest: digest,
    syncedAt: '2026-09-07T00:00:00.000Z',
  });

  /** A plan that was made some time ago, as far as noting it is concerned */
  const planned = (
    before: DocumentSyncPlan['before']
  ): Pick<DocumentSyncPlan, 'before' | 'plannedAt'> => ({
    before,
    plannedAt: BEGAN_AT,
  });

  /** What a server answers that lists the tree, entries and Trash as well */
  const server = (
    ...entries: Array<[string, string | null]>
  ): ServerProject => ({
    projectId: 'id-1',
    manifest: manifest([['u:p:elements', 't1'], ...entries]),
  });

  /** What a server answers that lists only chapters outside the Trash */
  const olderServer = (
    ...entries: Array<[string, string | null]>
  ): ServerProject => ({ projectId: 'id-1', manifest: manifest(entries) });

  /** Note what the server held of a document when this device last asked. */
  const noteHeld = (
    documentId: string,
    digest: string,
    heldRevision: string,
    projectId = 'id-1'
  ) =>
    syncState.getMany.mockResolvedValue(
      new Map([
        [
          documentId,
          { ...record(documentId, null, digest), projectId, heldRevision },
        ],
      ])
    );

  beforeEach(() => {
    manifestService = { getManifest: vi.fn() };
    syncState = {
      getMany: vi.fn().mockResolvedValue(new Map()),
      setMany: vi.fn().mockResolvedValue(undefined),
    };
    documentService = {
      getLocalStateDigest: vi.fn().mockResolvedValue(null),
    };
    logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        DocumentSyncPlannerService,
        { provide: DocumentSyncManifestService, useValue: manifestService },
        { provide: DocumentSyncStateService, useValue: syncState },
        { provide: DocumentService, useValue: documentService },
        { provide: LoggerService, useValue: logger },
      ],
    });
    service = TestBed.inject(DocumentSyncPlannerService);
  });

  it('syncs everything when the manifest is unavailable', async () => {
    manifestService.getManifest.mockResolvedValue(null);

    const plan = await service.plan('u', 'p', ['u:p:a', 'u:p:b']);

    expect(plan.toSync).toEqual(['u:p:a', 'u:p:b']);
    expect(plan.skipped).toEqual([]);
    expect(plan.before).toBeNull();
  });

  it('skips a document whose revision and local digest are unchanged', async () => {
    manifestService.getManifest.mockResolvedValue(manifest([['u:p:a', 'r1']]));
    syncState.getMany.mockResolvedValue(
      new Map([['u:p:a', record('u:p:a', 'r1', 'd1')]])
    );
    documentService.getLocalStateDigest.mockResolvedValue('d1');

    const plan = await service.plan('u', 'p', ['u:p:a']);

    expect(plan.skipped).toEqual(['u:p:a']);
    expect(plan.toSync).toEqual([]);
    expect(plan.before?.get('u:p:a')?.revision).toBe('r1');
  });

  it('syncs when the server revision changed', async () => {
    manifestService.getManifest.mockResolvedValue(manifest([['u:p:a', 'r2']]));
    syncState.getMany.mockResolvedValue(
      new Map([['u:p:a', record('u:p:a', 'r1', 'd1')]])
    );
    documentService.getLocalStateDigest.mockResolvedValue('d1');

    const plan = await service.plan('u', 'p', ['u:p:a']);

    expect(plan.toSync).toEqual(['u:p:a']);
    expect(plan.skipped).toEqual([]);
  });

  it('syncs when the local digest changed (unsynced local edits)', async () => {
    manifestService.getManifest.mockResolvedValue(manifest([['u:p:a', 'r1']]));
    syncState.getMany.mockResolvedValue(
      new Map([['u:p:a', record('u:p:a', 'r1', 'd1')]])
    );
    documentService.getLocalStateDigest.mockResolvedValue('d2');

    const plan = await service.plan('u', 'p', ['u:p:a']);

    expect(plan.toSync).toEqual(['u:p:a']);
  });

  it('syncs a document with no local record', async () => {
    manifestService.getManifest.mockResolvedValue(manifest([['u:p:a', 'r1']]));
    syncState.getMany.mockResolvedValue(new Map());

    const plan = await service.plan('u', 'p', ['u:p:a']);

    expect(plan.toSync).toEqual(['u:p:a']);
    expect(documentService.getLocalStateDigest).not.toHaveBeenCalled();
  });

  it('syncs a document with an unknown or null revision', async () => {
    manifestService.getManifest.mockResolvedValue({
      documents: [
        { documentId: 'u:p:a', revision: 'r1', unknown: true },
        { documentId: 'u:p:b', revision: null },
      ],
    });
    syncState.getMany.mockResolvedValue(
      new Map([
        ['u:p:a', record('u:p:a', 'r1', 'd1')],
        ['u:p:b', record('u:p:b', null, 'd1')],
      ])
    );
    documentService.getLocalStateDigest.mockResolvedValue('d1');

    const plan = await service.plan('u', 'p', ['u:p:a', 'u:p:b']);

    expect(plan.toSync).toEqual(['u:p:a', 'u:p:b']);
  });

  it('syncs a document missing from the manifest', async () => {
    manifestService.getManifest.mockResolvedValue(manifest([['u:p:a', 'r1']]));
    syncState.getMany.mockResolvedValue(new Map());

    const plan = await service.plan('u', 'p', ['u:p:a', 'u:p:new']);

    expect(plan.toSync).toContain('u:p:new');
  });

  it('does not read a local digest for documents that cannot be skipped', async () => {
    // No manifest entry for u:p:a => not a skip candidate => no IndexedDB read.
    manifestService.getManifest.mockResolvedValue(manifest([['u:p:b', 'r1']]));
    syncState.getMany.mockResolvedValue(new Map());

    await service.plan('u', 'p', ['u:p:a']);

    expect(documentService.getLocalStateDigest).not.toHaveBeenCalled();
  });

  it('syncs everything when the checkpoint store cannot be read', async () => {
    manifestService.getManifest.mockResolvedValue(manifest([['u:p:a', 'r1']]));
    syncState.getMany.mockRejectedValue(new Error('IndexedDB unavailable'));

    const plan = await service.plan('u', 'p', ['u:p:a']);

    expect(plan.toSync).toEqual(['u:p:a']);
    expect(plan.skipped).toEqual([]);
    // The manifest was read, so the run can still be checkpointed.
    expect(plan.before?.get('u:p:a')?.revision).toBe('r1');
    expect(logger.warn).toHaveBeenCalled();
  });

  it('syncs a candidate whose local state cannot be read', async () => {
    manifestService.getManifest.mockResolvedValue(manifest([['u:p:a', 'r1']]));
    syncState.getMany.mockResolvedValue(
      new Map([['u:p:a', record('u:p:a', 'r1', 'd1')]])
    );
    documentService.getLocalStateDigest.mockResolvedValue(null);

    const plan = await service.plan('u', 'p', ['u:p:a']);

    expect(plan.toSync).toEqual(['u:p:a']);
  });

  it('reads digests for every candidate across concurrency batches', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e'].map(id => `u:p:${id}`);
    manifestService.getManifest.mockResolvedValue(
      manifest(ids.map(id => [id, 'r1']))
    );
    syncState.getMany.mockResolvedValue(
      new Map(ids.map(id => [id, record(id, 'r1', `d-${id}`)]))
    );
    // Only u:p:c has local edits since its checkpoint.
    documentService.getLocalStateDigest.mockImplementation((id: string) =>
      Promise.resolve(id === 'u:p:c' ? 'edited' : `d-${id}`)
    );

    const plan = await service.plan('u', 'p', ids);

    expect(documentService.getLocalStateDigest).toHaveBeenCalledTimes(5);
    expect(plan.toSync).toEqual(['u:p:c']);
    expect(plan.skipped).toEqual(['u:p:a', 'u:p:b', 'u:p:d', 'u:p:e']);
  });

  describe('record', () => {
    it('does not checkpoint a document whose revision is null, unknown or missing afterwards', async () => {
      const before = new Map([
        ['u:p:null', { documentId: 'u:p:null', revision: null }],
        [
          'u:p:unknown-before',
          { documentId: 'u:p:unknown-before', revision: 'r1', unknown: true },
        ],
        [
          'u:p:unknown-after',
          { documentId: 'u:p:unknown-after', revision: 'r1' },
        ],
        ['u:p:gone', { documentId: 'u:p:gone', revision: 'r1' }],
      ]);
      manifestService.getManifest.mockResolvedValue({
        documents: [
          { documentId: 'u:p:null', revision: null },
          { documentId: 'u:p:unknown-before', revision: 'r1' },
          { documentId: 'u:p:unknown-after', revision: 'r1', unknown: true },
        ],
      });

      await service.record(
        'u',
        'p',
        planned(before),
        new Map([...before.keys()].map(id => [id, `d-${id}`]))
      );

      expect(syncState.setMany).not.toHaveBeenCalled();
    });

    it('does not reject when the checkpoint write fails', async () => {
      manifestService.getManifest.mockResolvedValue(
        manifest([['u:p:a', 'r1']])
      );
      syncState.setMany.mockRejectedValue(new Error('quota exceeded'));

      await expect(
        service.record(
          'u',
          'p',
          planned(
            new Map([['u:p:a', { documentId: 'u:p:a', revision: 'r1' }]])
          ),
          new Map([['u:p:a', 'd-a']])
        )
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalled();
    });

    it('persists checkpoints only for revisions stable across the run', async () => {
      const before = new Map([
        ['u:p:a', { documentId: 'u:p:a', revision: 'r1' }],
        ['u:p:b', { documentId: 'u:p:b', revision: 'r1' }],
      ]);
      manifestService.getManifest.mockResolvedValue(
        manifest([
          ['u:p:a', 'r1'],
          ['u:p:b', 'r2'],
        ])
      );

      await service.record(
        'u',
        'p',
        planned(before),
        new Map([
          ['u:p:a', 'd-a'],
          ['u:p:b', 'd-b'],
        ]),
        'id-1'
      );

      expect(syncState.setMany).toHaveBeenCalledTimes(1);
      const records = syncState.setMany.mock
        .calls[0][0] as DocumentSyncRecord[];
      expect(records.map(r => r.documentId)).toEqual(['u:p:a']);
      expect(records[0].serverRevision).toBe('r1');
      expect(records[0].stateDigest).toBe('d-a');
      expect(records[0].projectId).toBe('id-1');
    });

    it('does not checkpoint what the server could not store', async () => {
      const entry = { documentId: 'u:p:a', revision: 'r1' };
      manifestService.getManifest.mockResolvedValue({
        documents: [entry],
        unsaved: ['u:p:a'],
      });

      await service.record(
        'u',
        'p',
        planned(new Map([['u:p:a', entry]])),
        new Map([['u:p:a', 'd-a']]),
        'id-1'
      );

      expect(syncState.setMany).not.toHaveBeenCalled();
    });

    it('does nothing when checkpointing is disabled (null before)', async () => {
      await service.record(
        'u',
        'p',
        planned(null),
        new Map([['u:p:a', 'd-a']])
      );
      expect(manifestService.getManifest).not.toHaveBeenCalled();
      expect(syncState.setMany).not.toHaveBeenCalled();
    });

    it('does nothing when there are no successful digests', async () => {
      await service.record(
        'u',
        'p',
        planned(new Map([['u:p:a', { documentId: 'u:p:a', revision: 'r1' }]])),
        new Map()
      );
      expect(syncState.setMany).not.toHaveBeenCalled();
    });

    it('skips checkpointing when the post-sync manifest is unavailable', async () => {
      manifestService.getManifest.mockResolvedValue(null);

      await service.record(
        'u',
        'p',
        planned(new Map([['u:p:a', { documentId: 'u:p:a', revision: 'r1' }]])),
        new Map([['u:p:a', 'd-a']])
      );

      expect(syncState.setMany).not.toHaveBeenCalled();
    });
  });

  describe('findUnconfirmed', () => {
    it('leaves out what the server still holds as it is here', async () => {
      noteHeld('u:p:a', 'd1', 'r1');
      documentService.getLocalStateDigest.mockResolvedValue('d1');

      await expect(
        service.findUnconfirmed(['u:p:a'], server(['u:p:a', 'r1']))
      ).resolves.toEqual([]);
      expect(manifestService.getManifest).not.toHaveBeenCalled();
    });

    it('finds what was written since', async () => {
      noteHeld('u:p:a', 'd1', 'r1');
      documentService.getLocalStateDigest.mockResolvedValue('d2');

      await expect(
        service.findUnconfirmed(['u:p:a'], server(['u:p:a', 'r1']))
      ).resolves.toEqual(['u:p:a']);
    });

    it.each<[string, ServerProject]>([
      ['has lost', server()],
      ['has lost what was in', server(['u:p:a', null])],
      ['has another state of', server(['u:p:a', 'r2'])],
      [
        'cannot read',
        {
          projectId: 'id-1',
          manifest: {
            documents: [
              { documentId: 'u:p:elements', revision: 't1' },
              { documentId: 'u:p:a', revision: null, unknown: true },
            ],
          },
        },
      ],
    ])('finds a document that the server %s', async (_, now) => {
      noteHeld('u:p:a', 'd1', 'r1');
      documentService.getLocalStateDigest.mockResolvedValue('d1');

      await expect(service.findUnconfirmed(['u:p:a'], now)).resolves.toEqual([
        'u:p:a',
      ]);
    });

    it('knows an entry by the name the server has for it', async () => {
      const hero = 'worldbuilding:u:p:hero';
      noteHeld(hero, 'd1', 'r1');
      documentService.getLocalStateDigest.mockResolvedValue('d1');

      await expect(
        service.findUnconfirmed([hero], server(['u:p:hero', 'r1']))
      ).resolves.toEqual([]);
      await expect(service.findUnconfirmed([hero], server())).resolves.toEqual([
        hero,
      ]);
    });

    it('takes the revision of a bulk sync for what the server held', async () => {
      syncState.getMany.mockResolvedValue(
        new Map([
          ['u:p:a', { ...record('u:p:a', 'r1', 'd1'), projectId: 'id-1' }],
        ])
      );
      documentService.getLocalStateDigest.mockResolvedValue('d1');

      await expect(
        service.findUnconfirmed(['u:p:a'], server(['u:p:a', 'r1']))
      ).resolves.toEqual([]);
    });

    it('goes by the records for what an older server does not list', async () => {
      const hero = 'worldbuilding:u:p:hero';
      noteHeld(hero, 'd1', 'r1');
      documentService.getLocalStateDigest.mockResolvedValue('d1');

      await expect(
        service.findUnconfirmed([hero], olderServer(['u:p:a', 'r1']))
      ).resolves.toEqual([]);
    });

    it('knows what was edited here since', async () => {
      const editedAt = '2026-12-31T10:00:00.000Z';
      syncState.getMany.mockResolvedValue(
        new Map([
          ['u:p:a', { ...record('u:p:a', 'r1', 'd1'), editedAt }],
          ['u:p:b', record('u:p:b', 'r1', 'd1')],
        ])
      );

      await expect(
        service.findEdited(['u:p:a', 'u:p:b', 'u:p:c'])
      ).resolves.toEqual(['u:p:a']);

      syncState.getMany.mockRejectedValueOnce(new Error('unreadable'));
      await expect(service.findEdited(['u:p:a'])).rejects.toThrow('unreadable');
    });

    it("doesn't trust a record made without asking the server", async () => {
      syncState.getMany.mockResolvedValue(
        new Map([['u:p:a', record('u:p:a', 'r1', 'd1')]])
      );
      documentService.getLocalStateDigest.mockResolvedValue('d1');

      await expect(
        service.findUnconfirmed(['u:p:a'], server(['u:p:a', 'r1']))
      ).resolves.toEqual(['u:p:a']);
      await expect(service.findUnconfirmed(['u:p:a'])).resolves.toEqual([
        'u:p:a',
      ]);
    });

    it("doesn't trust the record of an earlier project at the address", async () => {
      noteHeld('u:p:a', 'd1', 'r1', 'deleted-project');
      documentService.getLocalStateDigest.mockResolvedValue('d1');

      await expect(
        service.findUnconfirmed(['u:p:a'], server(['u:p:a', 'r1']))
      ).resolves.toEqual(['u:p:a']);
    });

    it('goes by the records alone when the server is out of reach', async () => {
      noteHeld('u:p:a', 'd1', 'r1');
      documentService.getLocalStateDigest.mockResolvedValue('d1');

      await expect(service.findUnconfirmed(['u:p:a'])).resolves.toEqual([]);
    });

    it('finds documents without a record or that cannot be read', async () => {
      documentService.getLocalStateDigest.mockImplementation((id: string) =>
        Promise.resolve(id === 'u:p:a' ? 'd1' : null)
      );

      await expect(
        service.findUnconfirmed(['u:p:a', 'u:p:b'], server(['u:p:a', 'r1']))
      ).resolves.toEqual(['u:p:a', 'u:p:b']);
    });

    it('puts the tree and what was edited here first', async () => {
      const edited = { ...record('u:p:b', null, ''), editedAt: BEGAN_AT };
      syncState.getMany.mockResolvedValue(new Map([['u:p:b', edited]]));
      documentService.getLocalStateDigest.mockResolvedValue('d1');

      await expect(
        service.findUnconfirmed(['u:p:elements', 'u:p:a', 'u:p:b'], server())
      ).resolves.toEqual(['u:p:elements', 'u:p:b', 'u:p:a']);
    });

    it('leaves out a document in which nothing was written', async () => {
      documentService.getLocalStateDigest.mockResolvedValue(
        yjsStateDigest(new Y.Doc())
      );

      await expect(
        service.findUnconfirmed(['u:p:a'], server())
      ).resolves.toEqual([]);
    });
  });

  describe('findDoubtful', () => {
    afterEach(() => {
      expect(documentService.getLocalStateDigest).not.toHaveBeenCalled();
    });

    it('finds what the server has nothing of, whether or not it was noted', async () => {
      const hero = 'worldbuilding:u:p:hero';
      noteHeld('u:p:a', 'd1', 'r1');

      await expect(
        service.findDoubtful(
          ['u:p:a', 'u:p:b', 'u:p:c', hero],
          server(['u:p:b', null], ['u:p:c', 'r1'])
        )
      ).resolves.toEqual(['u:p:a', 'u:p:b', hero]);
    });

    it('finds what the server has in another state than it was noted with', async () => {
      noteHeld('u:p:a', 'd1', 'r1');

      await expect(
        service.findDoubtful(['u:p:a', 'u:p:b'], server(['u:p:a', 'r0']))
      ).resolves.toEqual(['u:p:a', 'u:p:b']);
      await expect(
        service.findDoubtful(['u:p:a'], server(['u:p:a', 'r1']))
      ).resolves.toEqual([]);
    });

    it('finds what was edited here since the server was asked', async () => {
      syncState.getMany.mockResolvedValue(
        new Map([
          [
            'u:p:a',
            {
              ...record('u:p:a', 'r1', 'd1'),
              projectId: 'id-1',
              editedAt: '2026-09-08T00:00:00.000Z',
            },
          ],
        ])
      );

      await expect(
        service.findDoubtful(
          ['u:p:a', 'u:p:b'],
          server(['u:p:a', 'r1'], ['u:p:b', 'r1'])
        )
      ).resolves.toEqual(['u:p:a']);
    });

    it("leaves out others' documents that this device never compared", async () => {
      await expect(
        service.findDoubtful(['u:p:a'], server(['u:p:a', 'r1']))
      ).resolves.toEqual([]);
    });

    it('leaves out what the server cannot read at the moment', async () => {
      noteHeld('u:p:a', 'd1', 'r1');
      const now = server(['u:p:a', null]);
      now.manifest.documents[1].unknown = true;

      await expect(service.findDoubtful(['u:p:a'], now)).resolves.toEqual([]);
    });

    it('leaves out what an earlier project at the address held', async () => {
      noteHeld('u:p:a', 'd1', 'r1', 'deleted-project');

      await expect(service.findDoubtful(['u:p:a'], server())).resolves.toEqual(
        []
      );
    });

    it('asks an older server only about what it lists', async () => {
      noteHeld('u:p:a', 'd1', 'r1');

      await expect(
        service.findDoubtful(
          ['u:p:a', 'u:p:b', 'worldbuilding:u:p:hero'],
          olderServer(['u:p:a', null], ['u:p:b', 'r1'])
        )
      ).resolves.toEqual(['u:p:a']);
    });
  });

  it('knows a document of this server project from one of another', async () => {
    const record = { documentId: 'u:p:a', stateDigest: 'd1', syncedAt: '' };
    syncState.getMany.mockResolvedValue(
      new Map([
        ['u:p:a', { ...record, serverRevision: null, projectId: 'id-1' }],
      ])
    );

    await expect(service.wasHeldBy('id-1', 'u:p:a')).resolves.toBe(true);
    await expect(service.wasHeldBy('id-2', 'u:p:a')).resolves.toBe(false);
    await expect(service.wasHeldBy('id-1', 'u:p:b')).resolves.toBe(false);
  });

  describe('confirm', () => {
    it('keeps which project holds which state, and its revision there', async () => {
      const hero = 'worldbuilding:u:p:hero';
      const digests = new Map([
        ['u:p:a', 'd1'],
        [hero, 'd2'],
      ]);

      await service.confirm(
        server(['u:p:a', 'r1'], ['u:p:hero', 'r2']),
        digests,
        BEGAN_AT
      );

      const noted = {
        serverRevision: null,
        syncedAt: BEGAN_AT,
        projectId: 'id-1',
      };
      expect(syncState.setMany).toHaveBeenCalledWith([
        {
          documentId: 'u:p:a',
          stateDigest: 'd1',
          heldRevision: 'r1',
          ...noted,
        },
        { documentId: hero, stateDigest: 'd2', heldRevision: 'r2', ...noted },
      ]);
    });

    it('does not reject when the record cannot be written', async () => {
      syncState.setMany.mockRejectedValue(new Error('QuotaExceededError'));

      await expect(
        service.confirm(
          server(['u:p:a', 'r1']),
          new Map([['u:p:a', 'd1']]),
          BEGAN_AT
        )
      ).resolves.toBeUndefined();
    });
  });
});
