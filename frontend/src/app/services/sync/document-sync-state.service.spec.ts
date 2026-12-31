import 'fake-indexeddb/auto';

import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { StorageContextService } from '@services/core/storage-context.service';
import { StorageService } from '@services/local/storage.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  closeLikeSystem,
  refuseWrites,
} from '../../../testing/document-database';
import {
  type DocumentSyncRecord,
  DocumentSyncStateService,
} from './document-sync-state.service';

describe('DocumentSyncStateService', () => {
  let service: DocumentSyncStateService;
  let prefix: string;

  function record(
    documentId: string,
    revision: string | null = 'r1',
    digest = 'digest-r1'
  ): DocumentSyncRecord {
    return {
      documentId,
      serverRevision: revision,
      stateDigest: digest,
      syncedAt: '2026-09-07T00:00:00.000Z',
    };
  }

  beforeEach(() => {
    prefix = `sync-state-${Math.random().toString(16).slice(2, 8)}:`;
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        DocumentSyncStateService,
        {
          provide: StorageContextService,
          useValue: { prefixDbName: vi.fn((name: string) => prefix + name) },
        },
      ],
    });
    service = TestBed.inject(DocumentSyncStateService);
  });

  it('returns null for unknown documents', async () => {
    expect(await service.get('u:p:d')).toBeNull();
  });

  it('stores, updates and deletes records', async () => {
    await service.set(record('u:p:d'));
    expect(await service.get('u:p:d')).toEqual(record('u:p:d'));

    await service.set(record('u:p:d', 'r2', 'digest-r2'));
    expect((await service.get('u:p:d'))?.serverRevision).toBe('r2');

    await service.delete('u:p:d');
    expect(await service.get('u:p:d')).toBeNull();
  });

  it('goes on after the system has closed the database', async () => {
    await service.set(record('u:p:d'));
    closeLikeSystem(
      await TestBed.inject(StorageService).initializeDatabase({
        dbName: `${prefix}inkweld-document-sync-state`,
        version: 1,
        stores: {},
      })
    );

    expect(await service.get('u:p:d')).toEqual(record('u:p:d'));
  });

  it('fails when a full disk undoes what it wrote', async () => {
    const full = refuseWrites();

    await expect(service.set(record('u:p:a'))).rejects.toThrow('No room');
    await expect(service.setMany([record('u:p:b')])).rejects.toThrow('No room');

    full.mockRestore();
    expect((await service.getMany(['u:p:a', 'u:p:b'])).size).toBe(0);
  });

  it('reads many records in one call and omits missing keys', async () => {
    await service.setMany([record('u:p:a'), record('u:p:b')]);

    const found = await service.getMany(['u:p:a', 'u:p:b', 'u:p:missing']);

    expect(found.size).toBe(2);
    expect(found.get('u:p:a')?.serverRevision).toBe('r1');
    expect(found.has('u:p:missing')).toBe(false);
  });

  it('handles an empty read list without opening a transaction', async () => {
    expect((await service.getMany([])).size).toBe(0);
  });

  it('treats a null server revision as a valid stored record', async () => {
    await service.set(record('u:p:empty', null, 'digest-empty'));
    expect((await service.get('u:p:empty'))?.serverRevision).toBeNull();
  });

  describe('noteEdit', () => {
    const before = '2026-09-06T23:59:59.000Z';
    const after = '2026-09-07T00:00:01.000Z';
    const held = { ...record('u:p:d'), projectId: 'id-1' };

    it('notes the edit of a document that was never synced', async () => {
      await service.noteEdit('u:p:d', after);

      expect(await service.get('u:p:d')).toEqual({
        documentId: 'u:p:d',
        serverRevision: null,
        stateDigest: '',
        syncedAt: '',
        editedAt: after,
      });
    });

    it('adds the edit to what is known of the document', async () => {
      await service.set(held);
      await service.noteEdit('u:p:d', after);
      expect(await service.get('u:p:d')).toEqual({ ...held, editedAt: after });
    });

    it('passes over an edit that the server was seen to hold', async () => {
      await service.set(held);
      await service.noteEdit('u:p:d', before);
      expect(await service.get('u:p:d')).toEqual(held);
    });

    it('is settled by a later sync that asked the server', async () => {
      await service.noteEdit('u:p:d', before);
      await service.setMany([held]);
      expect(await service.get('u:p:d')).toEqual(held);
    });

    it.each([
      ['a sync that began before the edit', held, after],
      [
        'a sync that did not ask what the server holds',
        record('u:p:d'),
        before,
      ],
    ])('stays through %s', async (_, synced, editedAt) => {
      await service.noteEdit('u:p:d', editedAt);
      await service.setMany([synced]);
      expect(await service.get('u:p:d')).toEqual({ ...synced, editedAt });
    });
  });

  describe('moveProject', () => {
    const from = { username: 'u', slug: 'old' };
    const to = { username: 'u', slug: 'new' };

    it('takes what is known of each document to the new address', async () => {
      await service.setMany([
        { ...record('u:old:elements'), projectId: 'id-1' },
        record('u:old:chapter', 'r2'),
        record('worldbuilding:u:old:hero', 'r3'),
        record('u:old-times:chapter', 'r4'),
        record('worldbuilding:other:old:hero', 'r5'),
      ]);

      await service.moveProject(from, to);

      expect(await service.get('u:new:elements')).toEqual({
        ...record('u:new:elements'),
        projectId: 'id-1',
      });
      expect(await service.get('u:new:chapter')).toEqual(
        record('u:new:chapter', 'r2')
      );
      expect(await service.get('worldbuilding:u:new:hero')).toEqual(
        record('worldbuilding:u:new:hero', 'r3')
      );
      expect(await service.get('u:old:chapter')).toBeNull();
      expect(await service.get('worldbuilding:u:old:hero')).toBeNull();
      expect(await service.get('u:old-times:chapter')).not.toBeNull();
      expect(await service.get('worldbuilding:other:old:hero')).not.toBeNull();
    });

    it('says of two copies that were joined that nobody has seen the result', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 9, 1) });
      await service.setMany([
        record('u:old:chapter', 'r2'),
        record('u:new:chapter', 'r7'),
      ]);

      await service.moveProject(from, to);
      vi.useRealTimers();

      expect(await service.get('u:old:chapter')).toBeNull();
      expect(await service.get('u:new:chapter')).toEqual({
        documentId: 'u:new:chapter',
        serverRevision: null,
        stateDigest: '',
        syncedAt: '',
        editedAt: '2026-10-01T00:00:00.000Z',
      });
    });
  });

  it('keeps each account context in its own database', async () => {
    const accountA = prefix;
    await service.set(record('u:p:d', 'rA'));

    prefix = `${accountA}other:`;
    expect(await service.get('u:p:d')).toBeNull();
    await service.set(record('u:p:d', 'rB'));

    prefix = accountA;
    expect((await service.get('u:p:d'))?.serverRevision).toBe('rA');
  });

  it('does not hand a stale open to a different account', async () => {
    const accountA = prefix;
    await service.set(record('u:p:d', 'rA'));
    const accountB = `${accountA}b:`;

    // Without a connection, account A's read starts an open that is still
    // pending when the context switches to account B.
    TestBed.inject(StorageService).closeAll();
    const readA = service.get('u:p:d');
    prefix = accountB;
    const readB = service.get('u:p:d');

    expect((await readA)?.serverRevision).toBe('rA');
    expect(await readB).toBeNull();
  });

  it('releases its handle so the database can be deleted', async () => {
    await service.set(record('u:p:d'));
    const name = `${prefix}inkweld-document-sync-state`;

    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(new Error('delete failed'));
      request.onblocked = () => reject(new Error('delete blocked'));
    });

    // The next call reopens a fresh, empty database.
    expect(await service.get('u:p:d')).toBeNull();
  });
});
