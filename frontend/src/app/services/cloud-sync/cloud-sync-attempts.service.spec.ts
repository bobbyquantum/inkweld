import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LoggerService } from '@services/core/logger.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mock } from 'vitest-mock-extended';

import { CloudSyncAttemptsService } from './cloud-sync-attempts.service';
import { OtherProjectError } from './project-origin';
import {
  RemoteAuthError,
  RemoteConflictError,
  RemoteFileError,
  RemoteFileNotFoundError,
  RemoteRateLimitError,
  RemoteReauthRequiredError,
} from './remote-store.interface';
import { InMemoryRemoteStore } from './testing/in-memory-remote-store';

const MINUTE = 60_000;

describe('CloudSyncAttemptsService', () => {
  const path = '/projects/bobby/novel/media/map';
  const part = { path, kind: 'file' as const, name: 'map.png' };
  let service: CloudSyncAttemptsService;
  let store: InMemoryRemoteStore;

  beforeEach(() => {
    vi.useFakeTimers();
    store = new InMemoryRemoteStore();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: LoggerService, useValue: mock<LoggerService>() },
      ],
    });
    service = TestBed.inject(CloudSyncAttemptsService);
  });

  afterEach(() => vi.useRealTimers());

  describe('attempt', () => {
    it('returns nothing when the step went through', async () => {
      const step = vi.fn(() => Promise.resolve('done'));

      expect(await service.attempt(store, part, step)).toBeUndefined();
      expect(step).toHaveBeenCalledOnce();
    });

    it('returns what failed while the storage answers', async () => {
      const error = new Error('Answer 500');

      const failure = await service.attempt(store, part, () =>
        Promise.reject(error)
      );

      expect(failure).toEqual({ ...part, error, isUpload: false });
      expect(store.log).toEqual(['list /']);
    });

    it('takes the storage at its word when that refuses a file', async () => {
      const error = new RemoteFileError(path, 'forbidden');

      const failure = await service.attempt(store, part, () =>
        Promise.reject(error)
      );

      expect(failure?.error).toBe(error);
      expect(store.log).toEqual([]);
    });

    it('fails when the storage does not answer either', async () => {
      const gone = new TypeError('Failed to fetch');
      store.errors.set('list /', gone);

      await expect(
        service.attempt(store, part, () => Promise.reject(new Error('x')))
      ).rejects.toBe(gone);
    });

    it.each([
      new RemoteRateLimitError(1000),
      new RemoteAuthError(),
      new RemoteReauthRequiredError(),
      new OtherProjectError('bobby/novel'),
    ])('fails when the rest cannot go on: $message', async error => {
      await expect(
        service.attempt(store, part, () => Promise.reject(error))
      ).rejects.toBe(error);
      expect(store.log).toEqual([]);
    });

    it('fails when the file has been deleted since it was listed', async () => {
      const error = new RemoteFileNotFoundError(path);

      await expect(
        service.attempt(store, part, () => Promise.reject(error))
      ).rejects.toBe(error);
    });

    it('goes on without a file that is listed and can never be read', async () => {
      store.seed(path, 'x');
      const error = new RemoteFileNotFoundError(path);

      const failure = await service.attempt(store, part, () =>
        Promise.reject(error)
      );

      expect(failure?.error).toBe(error);
    });
  });

  describe('upload', () => {
    const refusal = new RemoteFileError(path, 'tooLarge');

    function puts(): number {
      return store.log.filter(entry => entry === `put ${path}`).length;
    }

    async function upload(content = 'picture'): Promise<unknown> {
      const failure = await service.attempt(store, part, () =>
        service.upload(store, path, content)
      );
      return failure?.error;
    }

    beforeEach(() => store.errors.set(`put ${path}`, refusal));

    it('passes on what the storage says about a file it takes', async () => {
      store.errors.clear();

      const info = await service.upload(store, path, 'picture');

      expect(info).toEqual(await store.stat(path));
    });

    it('marks the failure as one of an upload', async () => {
      const failure = await service.attempt(store, part, () =>
        service.upload(store, path, 'picture')
      );

      expect(failure).toEqual({ ...part, error: refusal, isUpload: true });
    });

    it('sends a file that failed again after a pause, which grows', async () => {
      expect(await upload()).toBe(refusal);
      expect(await upload()).toBe(refusal);
      expect(puts()).toBe(1);

      vi.advanceTimersByTime(MINUTE);
      await upload();
      expect(puts()).toBe(2);

      vi.advanceTimersByTime(MINUTE);
      await upload();
      expect(puts()).toBe(2);

      vi.advanceTimersByTime(MINUTE);
      await upload();
      expect(puts()).toBe(3);
    });

    it('never waits longer than half an hour', async () => {
      for (const _ of Array.from({ length: 10 })) {
        await upload();
        vi.advanceTimersByTime(30 * MINUTE);
      }

      expect(puts()).toBe(10);
    });

    it('sends other content at once', async () => {
      await upload('chapter');
      await upload('chapter, longer');

      expect(puts()).toBe(2);
    });

    it('sends everything at once when somebody asks for a sync', async () => {
      await upload();
      service.retryAll();
      await upload();

      expect(puts()).toBe(2);
    });

    it('forgets the failure once the file went up', async () => {
      await upload();
      store.errors.clear();
      vi.advanceTimersByTime(MINUTE);
      expect(await upload()).toBeUndefined();
      store.errors.set(`put ${path}`, refusal);

      await upload();
      vi.advanceTimersByTime(MINUTE);
      await upload();

      expect(puts()).toBe(4);
    });

    it('does not hold a file back because the connection broke', async () => {
      const gone = new TypeError('Failed to fetch');
      store.errors.set(`put ${path}`, gone);
      store.errors.set('list /', gone);
      await expect(upload()).rejects.toBe(gone);

      store.errors.clear();

      expect(await upload()).toBeUndefined();
      expect(puts()).toBe(2);
    });

    it('leaves a conflict to the caller, who merges and tries again', async () => {
      store.errors.clear();
      store.seed(path, 'theirs');

      await expect(
        service.upload(store, path, 'mine', { ifVersion: '0' })
      ).rejects.toBeInstanceOf(RemoteConflictError);
      await service.upload(store, path, 'both', { ifVersion: '1' });

      expect(store.text(path)).toBe('both');
    });
  });
});
