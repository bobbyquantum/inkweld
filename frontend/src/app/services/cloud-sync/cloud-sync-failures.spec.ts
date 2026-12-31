import { TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import { beforeEach, describe, expect, it } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  describeFailures,
  explainSyncError,
  isUnsent,
  nameFailures,
  PROJECT_LIST_KEY,
  type SyncPart,
} from './cloud-sync-failures';
import { NoFreeAddressError } from './project-origin';
import { RemoteConflictError, RemoteFileError } from './remote-store.interface';
import { syncFailure } from './testing/sync-failure';

describe('the names of what a sync went on without', () => {
  let transloco: TranslocoService;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [translocoTestProvider()] });
    transloco = TestBed.inject(TranslocoService);
  });

  it('are titles and file names, and a count of what has none', () => {
    const names = nameFailures(transloco, [
      syncFailure('snapshot'),
      syncFailure('text', { name: 'Chapter 1' }),
      syncFailure('file', { name: 'map.png' }),
      syncFailure('file'),
      syncFailure('file'),
      syncFailure('cover'),
      syncFailure('projectList'),
    ]);

    expect(names).toEqual([
      'Chapter 1',
      'map.png',
      'cover',
      'pictures and files (2)',
      'snapshots (1)',
    ]);
  });

  it.each<[SyncPart['kind'], string]>([
    ['wholeProject', 'the whole project'],
    ['tree', 'the project tree with its canvases and timelines'],
    ['details', 'title and description'],
    ['allFiles', 'pictures and files'],
    ['allSnapshots', 'snapshots'],
  ])('say what %s is', (kind, name) => {
    expect(nameFailures(transloco, [syncFailure(kind)])).toEqual([name]);
  });

  it('are joined with their projects, by reason', () => {
    const text = describeFailures(
      transloco,
      new Map([
        [
          'bobby/salt-roads',
          [
            syncFailure('text', { name: 'Chapter 1' }),
            syncFailure('file', { name: 'map.png', error: new Error('Other') }),
          ],
        ],
        ['bobby/harbour', [syncFailure('cover')]],
      ]),
      key => ({ 'bobby/salt-roads': 'Salt Roads' })[key] ?? 'Harbour'
    );

    expect(text).toBe(
      'Salt Roads: Chapter 1. Harbour: cover. Your cloud storage is full. Salt Roads: map.png. Other'
    );
  });

  it('are cut when there are many', () => {
    const chapters = Array.from({ length: 7 }, (_, i) =>
      syncFailure('text', { name: `C${i}` })
    );
    const all = new Map(
      ['a', 'b', 'c', 'd'].map(key => [key, chapters] as const)
    );

    expect(describeFailures(transloco, all, key => key)).toBe(
      [
        'a: C0, C1, C2, C3, C4 and 2 more.',
        'b: C0, C1, C2, C3, C4 and 2 more.',
        'c: C0, C1, C2, C3, C4 and 2 more.',
        '… Your cloud storage is full.',
      ].join(' ')
    );
  });

  it('are given for three reasons at most', () => {
    const failures = ['A', 'B', 'C', 'D'].map(reason =>
      syncFailure('cover', { error: new Error(reason) })
    );

    expect(
      describeFailures(transloco, new Map([['a', failures]]), key => key)
    ).toBe('a: cover. A a: cover. B a: cover. C …');
  });

  it('are left out when only the list of projects failed', () => {
    const failures = new Map([
      [PROJECT_LIST_KEY, [syncFailure('projectList')]],
    ]);

    expect(describeFailures(transloco, failures, key => key)).toBe(
      'Your cloud storage is full.'
    );
    expect(describeFailures(transloco, new Map(), key => key)).toBeNull();
  });
});

describe('explainSyncError', () => {
  let transloco: TranslocoService;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [translocoTestProvider()] });
    transloco = TestBed.inject(TranslocoService);
  });

  it.each([
    [
      new RemoteFileError('/x', 'tooLarge'),
      'The file is too large for your cloud storage.',
    ],
    [
      new RemoteFileError('/x', 'forbidden'),
      'Your cloud storage doesn’t allow it.',
    ],
    [
      new RemoteFileError('/x', 'damaged'),
      'The file in your cloud storage is damaged.',
    ],
    [new RemoteConflictError('/x'), 'Another device keeps changing it.'],
    [
      new NoFreeAddressError('ada/novel'),
      'Another project has its address, and all similar addresses are taken too.',
    ],
    [new Error('WebDAV PUT failed (500)'), 'WebDAV PUT failed (500)'],
    ['no error object', 'no error object'],
  ])('%s', (error, text) => {
    expect(explainSyncError(transloco, error)).toBe(text);
  });
});

describe('isUnsent', () => {
  it('is false only for what this device lacks', () => {
    expect(isUnsent(syncFailure('file'))).toBe(true);
    expect(isUnsent(syncFailure('text', { isUpload: false }))).toBe(true);
    expect(
      isUnsent(syncFailure('file', { isUpload: false, isDownload: true }))
    ).toBe(false);
  });
});
